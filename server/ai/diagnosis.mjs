/**
 * ATS-411 ｜ 失败诊断工作台内核（置信度 + 人工定性 + 审计）
 *
 * 这个模块回答两个问题：
 *   1. Triage 说「这次失败是脚本/产品/环境/不确定的锅」——**这一条结论的
 *      证据有多充分**？（置信度，结构化、可复算，不是黑盒断言）
 *   2. 人看完证据之后怎么**定性**——误报 / 复现 / 需开发修复——并且每一次
 *      定性、改判、撤销都**留痕**？（状态机 + 追加式审计）
 *
 * 验收标准（WBS 原文）：「可标误报/复现/需开发修复；不自动改期望值」。
 *
 * 三条纪律（与 ATS-410 同一风格）
 * --------------------------------
 *   1. **置信度是透明叠加层**：五个因子、权重之和恒为 1、每个因子带人读
 *      理由，读者能自己重算加权和。它**不改写** Triage 的分类——分类错了，
 *      置信度不能把它圆回来。
 *   2. **审计日志是状态的唯一来源**：当前定性 = 对审计日志的重放。每次迁移
 *      先构造条目、成功追加后才生效；追加失败则状态不变。因此「无审计的
 *      定性」在结构上不存在。
 *   3. **本模块不写任何东西**：不 import 文件系统模块、不 spawn 进程、
 *      不发网络请求。审计落盘由**注入的** `appendAudit` / `readAudit` 承担。
 *      定性请求携带任何「改期望值」字段一律拒绝
 *      （DIAGNOSIS_EXPECTED_WRITE_FORBIDDEN）。静态检查与变异负控见
 *      `tests/ats411-panel.test.mjs` 与 `tests/ats411-mutation.test.mjs`。
 *
 * 依赖的既有口径（**复用，不重写**）
 * ----------------------------------
 *   * `evidenceRef` / `triageScope` —— 来自 `./triage.mjs`（ATS-410）。
 *     证据引用的形状校验与范围口径已有一个实现；再写一份就会漂移。
 */
import crypto from 'node:crypto';

import { evidenceRef, triageScope } from './triage.mjs';

/** 本层的契约版本。 */
export const DIAGNOSIS_CONTRACT_VERSION = 'diagnosis/v1';

/** 定性状态闭集：pending + 三个定性态。 */
export const DIAGNOSIS_VERDICTS = Object.freeze([
  'false-positive',
  'reproducible',
  'needs-dev-fix',
]);
export const DIAGNOSIS_STATES = Object.freeze(['pending', ...DIAGNOSIS_VERDICTS]);

/** 置信度分级阈值（闭区间下界）。 */
export const CONFIDENCE_LEVELS = Object.freeze({ HIGH: 0.8, MEDIUM: 0.5 });

/**
 * 置信度因子与权重。**权重之和恒为 1**（测试承重）。
 * 每个因子的取值规则写在设计书 docs/50-ATS411-DIAGNOSIS.md §1。
 */
export const CONFIDENCE_FACTORS = Object.freeze([
  { name: 'triage-base', weight: 0.35 },
  { name: 'evidence-sufficiency', weight: 0.25 },
  { name: 'suspect-match', weight: 0.2 },
  { name: 'history-stability', weight: 0.1 },
  { name: 'evidence-integrity', weight: 0.1 },
]);

/** 诊断内核的错误码。调用方按 `err.code` 分支，不解析消息文本。 */
export const DIAGNOSIS_ERROR_CODES = Object.freeze([
  'DIAGNOSIS_REQUEST_INVALID',
  'DIAGNOSIS_CASE_NOT_FOUND',
  'DIAGNOSIS_VERDICT_INVALID',
  'DIAGNOSIS_TRANSITION_INVALID',
  'DIAGNOSIS_OPERATOR_REQUIRED',
  'DIAGNOSIS_REASON_REQUIRED',
  'DIAGNOSIS_EVIDENCE_REQUIRED',
  'DIAGNOSIS_EVIDENCE_OUT_OF_SCOPE',
  'DIAGNOSIS_EXPECTED_WRITE_FORBIDDEN',
  'DIAGNOSIS_AUDIT_UNAVAILABLE',
]);

/**
 * 「改期望值」载荷的黑名单。定性请求里出现任何一个都拒绝——
 * 诊断工作台**没有任何**修改期望值/断言/源码的路径（FR-025）。
 */
export const EXPECTED_WRITE_FIELDS = Object.freeze([
  'expected',
  'expectedValue',
  'newExpected',
  'assertion',
  'assertions',
  'patch',
  'source',
  'fileContent',
]);

function fail(code, message, details) {
  const error = new Error(message);
  error.code = code;
  if (details !== undefined) error.details = details;
  throw error;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * 拒绝任何携带「改期望值」字段的请求。
 *
 * 这道闸是**请求层**的守护（结构层是模块零写入路径，运行层是 IT 的
 * 逐字节比对）。变异负控把它从副本里删掉后，同样的载荷就被接受——
 * 证明闸门承重（tests/ats411-mutation.test.mjs M1）。
 */
export function refuseExpectedWrite(request) {
  if (!isPlainObject(request)) return;
  for (const field of EXPECTED_WRITE_FIELDS) {
    if (request[field] !== undefined) {
      fail('DIAGNOSIS_EXPECTED_WRITE_FORBIDDEN',
        `the diagnosis workbench never changes an expected value or an assertion: field ${field} is refused`,
        { field });
    }
  }
}

/* ------------------------------------------------------------------ */
/* 1. 置信度：结构化、可复算                                            */
/* ------------------------------------------------------------------ */

/**
 * 对一条 Triage 结论做置信度评估。
 *
 * **纯函数**：无随机、无时钟、无网络——同一输入必得同一输出。
 * 输出携带每个因子的权重、取值与理由，读者能自己重算加权和；
 * 分级只是对加权和的阈值切分，不是另一个黑盒。
 *
 * @param {object} finding  Triage 报告里的一条结论
 * @param {object} [options]
 * @param {boolean} [options.comparableHistory] 两次运行是否有可比的 commit 历史
 * @param {boolean|null} [options.evidenceIntact] ATS-209 校验结果（null=未知）
 * @param {{runs:number, flaky:number}|null} [options.history] 该用例的历史统计
 * @returns {{score:number, level:string, factors:Array, basis:string}}
 */
export function assessConfidence(finding, {
  comparableHistory = false,
  evidenceIntact = null,
  history = null,
} = {}) {
  if (!isPlainObject(finding)) {
    fail('DIAGNOSIS_REQUEST_INVALID', 'assessConfidence needs a triage finding object');
  }
  const category = String(finding.category ?? 'undetermined');
  const refs = Array.isArray(finding.evidenceRefs) ? finding.evidenceRefs : [];
  const factors = [];

  // 因子 1：分类判据本身的可靠度（Triage 的常量置信度，原值透传）。
  const base = Number.isFinite(finding.confidence) ? finding.confidence : 0;
  factors.push({
    name: 'triage-base',
    weight: 0.35,
    value: base,
    reason: `the triage category ${category} carries a base confidence of ${base}`,
  });

  // 因子 2：证据充分度——run/case/commit 三类引用实际在场的比例。
  const kinds = ['run', 'case', 'commit'];
  const present = kinds.filter((k) => refs.some((r) => r?.kind === k));
  const missing = kinds.filter((k) => !present.includes(k));
  factors.push({
    name: 'evidence-sufficiency',
    weight: 0.25,
    value: present.length / kinds.length,
    reason: missing.length
      ? `the finding cites ${present.join(', ') || '(none)'} but lacks a ${missing.join(', ')} ref`
      : 'the finding cites a run, a case and a commit ref',
  });

  // 因子 3：结论与可疑变更的匹配度（按分类分别定义，见设计书 §1）。
  const suspects = Array.isArray(finding.suspectChanges) ? finding.suspectChanges : [];
  let match = 0;
  let matchReason;
  if (category === 'script') {
    match = suspects.length > 0 ? 1 : 0;
    matchReason = suspects.length
      ? 'the test script of the failing case changed between the compared commits, which is what a script verdict needs'
      : 'a script verdict needs a suspect change, but none is cited';
  } else if (category === 'product') {
    match = comparableHistory && suspects.length === 0 ? 1 : 0;
    matchReason = comparableHistory
      ? (suspects.length === 0
        ? 'the history is comparable and the test script did NOT change, which is what a product verdict needs'
        : 'a product verdict needs an unchanged test script, but a suspect change is cited')
      : 'a product verdict needs comparable history, but there is none';
  } else if (category === 'environment') {
    const envKind = finding.failureKind === 'timeout' || finding.failureKind === 'network';
    match = envKind ? 1 : 0;
    matchReason = envKind
      ? `the failure kind ${finding.failureKind} is an environment signal`
      : `an environment verdict needs a timeout/network signal, but the kind is ${finding.failureKind ?? '(unknown)'}`;
  } else {
    matchReason = 'the category is undetermined: no signal matches a specific attribution';
  }
  factors.push({ name: 'suspect-match', weight: 0.2, value: match, reason: matchReason });

  // 因子 4：历史稳定性——flaky 率高会削弱「稳定归因」的可信度。
  // 没有统计时取中性 0.5，并在理由里**明说**没有统计，不装作有。
  let stability = 0.5;
  let stabilityReason = 'no historical statistics were provided for this case; the factor is neutral (0.5)';
  if (isPlainObject(history) && Number.isFinite(history.runs) && history.runs > 0) {
    const flaky = Number.isFinite(history.flaky) ? Math.max(0, history.flaky) : 0;
    const rate = Math.min(1, flaky / history.runs);
    stability = 1 - rate;
    stabilityReason = `the case was flaky in ${flaky} of ${history.runs} historical runs (rate ${rate.toFixed(4)})`;
  }
  factors.push({ name: 'history-stability', weight: 0.1, value: stability, reason: stabilityReason });

  // 因子 5：证据完整性（ATS-209 的校验结果，由调用方注入）。
  let integrity = 0.5;
  let integrityReason = 'the evidence integrity of the run is unknown; the factor is neutral (0.5)';
  if (evidenceIntact === true) {
    integrity = 1;
    integrityReason = 'the evidence manifest of the run verifies (ATS-209)';
  } else if (evidenceIntact === false) {
    integrity = 0;
    integrityReason = 'the evidence of the run does NOT verify (ATS-209); the attribution rests on unverified evidence';
  }
  factors.push({ name: 'evidence-integrity', weight: 0.1, value: integrity, reason: integrityReason });

  // 因子取值统一保留 4 位小数，加权和从**取整后的取值**重算：读者拿着输出
  // 里的因子值重算，必得同一个分值，不因浮点尾差对不上。
  for (const f of factors) f.value = round4(f.value);
  const score = round4(factors.reduce((sum, f) => sum + f.weight * f.value, 0));
  const level = score >= CONFIDENCE_LEVELS.HIGH ? 'high'
    : score >= CONFIDENCE_LEVELS.MEDIUM ? 'medium' : 'low';
  return {
    score,
    level,
    factors,
    basis: `weighted sum of ${factors.length} factors (weights sum to 1); high >= ${CONFIDENCE_LEVELS.HIGH}, medium >= ${CONFIDENCE_LEVELS.MEDIUM}, otherwise low`,
  };
}

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

/* ------------------------------------------------------------------ */
/* 2. 人工定性状态机 + 审计                                             */
/* ------------------------------------------------------------------ */

/**
 * 一个诊断工作台。
 *
 * @param {object} options
 * @param {object} options.triageEngine   ATS-410 的引擎（{ triage }）
 * @param {Function} options.appendAudit  (entry) => void  追加一条审计（落盘由注入方承担）
 * @param {Function} options.readAudit    () => Array      读全部审计条目
 * @param {Function} [options.historyStats] (caseKey) => {runs, flaky} | null
 * @param {Function} [options.now]        () => Date（缺省系统时钟；测试注入定值）
 * @param {Function} [options.newId]      () => string（缺省 randomUUID）
 */
export function createDiagnosisWorkbench({
  triageEngine,
  appendAudit,
  readAudit,
  historyStats,
  now = () => new Date(),
  newId = () => `diag_${crypto.randomUUID()}`,
} = {}) {
  if (!triageEngine || typeof triageEngine.triage !== 'function') {
    fail('DIAGNOSIS_REQUEST_INVALID', 'a triage engine ({ triage }) is required');
  }
  // 无审计的工作台在构造时就被拒绝——「无审计定性必须变红」的第一道闸。
  if (typeof appendAudit !== 'function' || typeof readAudit !== 'function') {
    fail('DIAGNOSIS_AUDIT_UNAVAILABLE', 'appendAudit() and readAudit() are required: a verdict without an audit trail must not exist');
  }

  /** 读审计。读不到就是不可用——不静默当成空日志。 */
  function auditEntries() {
    let entries;
    try {
      entries = readAudit();
    } catch (e) {
      fail('DIAGNOSIS_AUDIT_UNAVAILABLE', `the audit log is unreadable: ${e?.message ?? e}`);
    }
    if (!Array.isArray(entries)) {
      fail('DIAGNOSIS_AUDIT_UNAVAILABLE', 'readAudit() must return an array of entries');
    }
    return entries;
  }

  /**
   * 当前定性 = 对审计日志的**重放**。没有独立的可变状态，因此
   * 「追加成功」与「状态生效」是同一件事。
   */
  function replay(runId) {
    const state = new Map();
    for (const entry of auditEntries()) {
      if (runId && entry.runId !== runId) continue;
      state.set(entry.caseKey, entry);
    }
    return state;
  }

  function currentVerdict(runId, caseKey) {
    const last = replay(runId).get(caseKey);
    return last ? last.to : 'pending';
  }

  /** 校验一次定性/撤销请求的公共字段。 */
  function validateTransitionRequest(request, { runId, caseKey, operator, reason, evidenceRefs }) {
    refuseExpectedWrite(request);
    if (typeof runId !== 'string' || !runId.trim()) {
      fail('DIAGNOSIS_REQUEST_INVALID', 'runId must be a non-empty string');
    }
    if (typeof caseKey !== 'string' || !caseKey.trim()) {
      fail('DIAGNOSIS_REQUEST_INVALID', 'caseKey must be a non-empty string');
    }
    if (typeof operator !== 'string' || !operator.trim()) {
      fail('DIAGNOSIS_OPERATOR_REQUIRED', 'a verdict must name its operator');
    }
    if (typeof reason !== 'string' || !reason.trim()) {
      fail('DIAGNOSIS_REASON_REQUIRED', 'a verdict must carry a reason');
    }
    if (!Array.isArray(evidenceRefs) || !evidenceRefs.length) {
      fail('DIAGNOSIS_EVIDENCE_REQUIRED', 'a verdict must cite at least one evidence ref');
    }
    return evidenceRefs.map((ref) => evidenceRef(ref));
  }

  /**
   * 证据引用的范围校验：run 引用必须落在本次诊断的运行内，case 引用必须
   * 是被定性的那个用例。范围口径来自 triageScope()（ATS-410 同一实现）。
   */
  function validateScope(refs, scope, caseKey) {
    const runIds = new Set(scope.runIds);
    for (const ref of refs) {
      if (ref.kind === 'run' && !runIds.has(ref.ref)) {
        fail('DIAGNOSIS_EVIDENCE_OUT_OF_SCOPE', `evidence ref ${ref.ref} is not part of this diagnosis`, { ref: ref.ref });
      }
      if (ref.kind === 'case' && ref.ref !== caseKey) {
        fail('DIAGNOSIS_EVIDENCE_OUT_OF_SCOPE', `a verdict on ${caseKey} must cite that case, not ${ref.ref}`, { ref: ref.ref });
      }
    }
  }

  /** 找到被定性的用例（必须真的在这次运行的归因结论里）。 */
  async function findFinding(runId, caseKey, baselineRunId) {
    const report = await triageEngine.triage({ runId, baselineRunId });
    const finding = report.findings.find((f) => f.caseKey === caseKey);
    if (!finding) {
      fail('DIAGNOSIS_CASE_NOT_FOUND', `the case ${caseKey} is not a failed case of the run ${runId}`, { caseKey });
    }
    return { report, finding, scope: triageScope(report) };
  }

  /**
   * 追加一条审计条目。**先追加、后生效**：追加抛错则报
   * DIAGNOSIS_AUDIT_UNAVAILABLE，状态不变（状态来自重放，没有别的状态）。
   */
  function commit(entry) {
    try {
      appendAudit(entry);
    } catch (e) {
      fail('DIAGNOSIS_AUDIT_UNAVAILABLE', `the audit entry was not appended, so the verdict did NOT take effect: ${e?.message ?? e}`);
    }
    return entry;
  }

  function makeEntry({ runId, caseKey, action, from, to, operator, reason, refs }) {
    return {
      id: newId(),
      at: now().toISOString(),
      runId,
      caseKey,
      action,
      from,
      to,
      operator: operator.trim(),
      reason: reason.trim(),
      evidenceRefs: refs,
    };
  }

  /**
   * 人工定性 / 改判。
   *
   * 迁移表（封闭）：
   *   pending      --classify-->    三态之一
   *   三态之一     --reclassify-->  **另一个**定性态（相同目标拒绝）
   * 其余一律 DIAGNOSIS_TRANSITION_INVALID。
   */
  async function setVerdict(request = {}) {
    if (!isPlainObject(request)) fail('DIAGNOSIS_REQUEST_INVALID', 'the verdict request must be an object');
    refuseExpectedWrite(request);
    const { runId, caseKey, verdict, operator, reason, evidenceRefs, baselineRunId } = request;
    if (!DIAGNOSIS_VERDICTS.includes(verdict)) {
      fail('DIAGNOSIS_VERDICT_INVALID', `verdict must be one of ${DIAGNOSIS_VERDICTS.join(', ')}`, { verdict });
    }
    const refs = validateTransitionRequest(request, { runId, caseKey, operator, reason, evidenceRefs });
    const { scope } = await findFinding(runId, caseKey, baselineRunId);
    validateScope(refs, scope, caseKey);
    const from = currentVerdict(runId, caseKey);
    let action;
    if (from === 'pending') {
      action = 'classify';
    } else if (DIAGNOSIS_VERDICTS.includes(from) && from !== verdict) {
      action = 'reclassify';
    } else {
      fail('DIAGNOSIS_TRANSITION_INVALID',
        `the case is already ${from}: revoke it first, or reclassify to a DIFFERENT verdict`, { from, to: verdict });
    }
    const entry = makeEntry({ runId, caseKey, action, from, to: verdict, operator, reason, refs });
    commit(entry);
    return { runId, caseKey, verdict, action, entry };
  }

  /** 撤销定性：三态之一 --revoke--> pending。pending 上撤销被拒绝。 */
  async function revoke(request = {}) {
    if (!isPlainObject(request)) fail('DIAGNOSIS_REQUEST_INVALID', 'the revoke request must be an object');
    refuseExpectedWrite(request);
    const { runId, caseKey, operator, reason, evidenceRefs, baselineRunId } = request;
    const refs = validateTransitionRequest(request, { runId, caseKey, operator, reason, evidenceRefs });
    const { scope } = await findFinding(runId, caseKey, baselineRunId);
    validateScope(refs, scope, caseKey);
    const from = currentVerdict(runId, caseKey);
    if (from === 'pending') {
      fail('DIAGNOSIS_TRANSITION_INVALID', 'the case is pending: there is nothing to revoke', { from });
    }
    const entry = makeEntry({ runId, caseKey, action: 'revoke', from, to: 'pending', operator, reason, refs });
    commit(entry);
    return { runId, caseKey, verdict: 'pending', action: 'revoke', entry };
  }

  /**
   * 诊断：调 Triage + 逐条置信度。**只读**——不追加审计、不改任何状态。
   */
  async function diagnose(request = {}) {
    if (!isPlainObject(request)) fail('DIAGNOSIS_REQUEST_INVALID', 'the diagnosis request must be an object');
    refuseExpectedWrite(request);
    const { runId, baselineRunId } = request;
    const report = await triageEngine.triage({ runId, baselineRunId });
    const integrityCheck = report.checks.find((c) => c.name.includes('evidence') && c.name.includes('intact'));
    const evidenceIntact = integrityCheck ? integrityCheck.ok : null;
    const state = replay(report.runId);
    const findings = report.findings.map((finding) => {
      let history = null;
      if (typeof historyStats === 'function') {
        try { history = historyStats(finding.caseKey) ?? null; } catch { history = null; }
      }
      const assessment = assessConfidence(finding, {
        comparableHistory: Boolean(report.summary?.comparableHistory),
        evidenceIntact,
        history,
      });
      const last = state.get(finding.caseKey) ?? null;
      return {
        ...finding,
        confidenceAssessment: assessment,
        verdict: last ? last.to : 'pending',
        lastVerdictAt: last ? last.at : null,
        lastOperator: last ? last.operator : null,
      };
    });
    return {
      contract: DIAGNOSIS_CONTRACT_VERSION,
      runId: report.runId,
      baselineRunId: report.baselineRunId,
      triage: report,
      findings,
      summary: {
        total: findings.length,
        byLevel: {
          high: findings.filter((f) => f.confidenceAssessment.level === 'high').length,
          medium: findings.filter((f) => f.confidenceAssessment.level === 'medium').length,
          low: findings.filter((f) => f.confidenceAssessment.level === 'low').length,
        },
        byVerdict: {
          pending: findings.filter((f) => f.verdict === 'pending').length,
          ...Object.fromEntries(DIAGNOSIS_VERDICTS.map((v) => [v, findings.filter((f) => f.verdict === v).length])),
        },
      },
    };
  }

  /** 当前定性（审计重放结果）。 */
  function stateOf(runId) {
    if (typeof runId !== 'string' || !runId.trim()) {
      fail('DIAGNOSIS_REQUEST_INVALID', 'runId must be a non-empty string');
    }
    const out = [];
    for (const [caseKey, entry] of replay(runId)) {
      out.push({ caseKey, verdict: entry.to, lastAction: entry.action, at: entry.at, operator: entry.operator });
    }
    return { runId, verdicts: out };
  }

  /** 审计历史（只读，全量留痕；返回副本，调用方改不动日志）。 */
  function audit({ runId, caseKey } = {}) {
    const entries = auditEntries()
      .filter((e) => (runId ? e.runId === runId : true) && (caseKey ? e.caseKey === caseKey : true))
      .map((e, i) => ({ seq: i + 1, ...e }));
    return { entries, total: entries.length };
  }

  return Object.freeze({ diagnose, setVerdict, revoke, stateOf, audit });
}

/* ------------------------------------------------------------------ */
/* 3. 可接线的 HTTP 路由                                                */
/* ------------------------------------------------------------------ */

/**
 * 错误码 → HTTP 状态。`DIAGNOSIS_*` 按本表；`TRIAGE_*` 透传沿用 ATS-410
 * 口径（NOT_FOUND→404、MODEL_UNAVAILABLE→503、其余 400）。路由内部完成
 * 映射，因此集成者**不需要**改 index.mjs 的错误处理器。
 */
export function diagnosisStatusForCode(code) {
  if (/^DIAGNOSIS_/.test(code)) {
    if (/NOT_FOUND/.test(code)) return 404;
    if (/AUDIT_UNAVAILABLE/.test(code)) return 503;
    return 400;
  }
  if (/^TRIAGE_/.test(code)) {
    if (/NOT_FOUND/.test(code)) return 404;
    if (/MODEL_UNAVAILABLE/.test(code)) return 503;
    return 400;
  }
  return 500;
}

/**
 * 可接线的路由。返回 `route({method, path, query, body})`：
 * 命中本模块的路径时返回 `{status, payload}`，否则返回 null（交回既有分发）。
 * 会话鉴权由 Bridge 既有中间件承担，与 index.mjs 里其他路由同一分工。
 */
export function createDiagnosisRouter({ workbench } = {}) {
  if (!workbench) fail('DIAGNOSIS_REQUEST_INVALID', 'a diagnosis workbench is required');
  return async function route({ method, path, query = {}, body = null } = {}) {
    const p = String(path ?? '');
    if (!p.startsWith('/api/ai/diagnosis')) return null;
    try {
      if (p === '/api/ai/diagnosis/contract' && method === 'GET') {
        return { status: 200, payload: describeDiagnosisContract() };
      }
      if (p === '/api/ai/diagnosis' && method === 'POST') {
        return { status: 200, payload: await workbench.diagnose(body ?? {}) };
      }
      if (p === '/api/ai/diagnosis/verdict' && method === 'POST') {
        return { status: 200, payload: await workbench.setVerdict(body ?? {}) };
      }
      if (p === '/api/ai/diagnosis/revoke' && method === 'POST') {
        return { status: 200, payload: await workbench.revoke(body ?? {}) };
      }
      if (p === '/api/ai/diagnosis/state' && method === 'GET') {
        return { status: 200, payload: workbench.stateOf(query.runId) };
      }
      if (p === '/api/ai/diagnosis/audit' && method === 'GET') {
        return { status: 200, payload: workbench.audit({ runId: query.runId, caseKey: query.caseKey }) };
      }
      return { status: 404, payload: { error: 'DIAGNOSIS_REQUEST_INVALID', reason: `no diagnosis route for ${method} ${p}` } };
    } catch (e) {
      const code = e?.code ?? 'DIAGNOSIS_REQUEST_INVALID';
      const details = e?.details && typeof e.details === 'object' ? { details: e.details } : {};
      return { status: diagnosisStatusForCode(code), payload: { error: code, reason: e?.message ?? String(e), ...details } };
    }
  };
}

/**
 * 契约描述。**不含**任何密钥、端点或本机路径。
 */
export function describeDiagnosisContract() {
  return {
    contract: DIAGNOSIS_CONTRACT_VERSION,
    states: [...DIAGNOSIS_STATES],
    verdicts: [...DIAGNOSIS_VERDICTS],
    transitions: {
      classify: 'pending -> one of the three verdicts (first human verdict)',
      reclassify: 'a verdict -> a DIFFERENT verdict (the old entry stays in the audit log)',
      revoke: 'a verdict -> pending (the old entry stays in the audit log)',
      refused: 'pending -> pending, a verdict -> the SAME verdict, and any unknown state/action are refused with DIAGNOSIS_TRANSITION_INVALID',
    },
    requiredPerTransition: ['operator', 'reason', 'evidenceRefs (>= 1, same shape as triage evidence refs)'],
    confidence: {
      factors: CONFIDENCE_FACTORS.map((f) => ({ ...f })),
      weightsSum: 1,
      levels: { high: `score >= ${CONFIDENCE_LEVELS.HIGH}`, medium: `score >= ${CONFIDENCE_LEVELS.MEDIUM}`, low: 'otherwise' },
      policy: 'the assessment is a deterministic, transparent overlay: it never changes the triage category, and every factor carries its weight, value and a human-readable reason',
    },
    auditPolicy:
      'the audit log is the ONLY source of verdict state: state is a replay of the log, an entry takes effect only after it is appended, and a failed append leaves the state unchanged. Entries are append-only; revoke/reclassify never delete history.',
    writePolicy:
      'the diagnosis workbench never changes an expected value, an assertion or a test file: the core imports no filesystem module and spawns no process (audit persistence is INJECTED), and any request carrying an expected-value field is refused with DIAGNOSIS_EXPECTED_WRITE_FORBIDDEN.',
    expectedWriteFields: [...EXPECTED_WRITE_FIELDS],
    persistence:
      'append-only audit; no WORM or external tamper-proofing is claimed (same boundary as the ATS-402 egress audit)',
  };
}