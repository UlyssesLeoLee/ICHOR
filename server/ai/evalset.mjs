/**
 * ATS-412 ｜ AI 固定评估集（误报、泄密、回归）
 *
 * 立场（docs/65）：
 *   1. 夹具是纯数据、冻结在模块里；确定性探针 + 注入 now=0，不用时钟/随机/网络；
 *   2. 只用本地确定性夹具：默认 subjects 就是仓库里既有的纯函数；
 *      夹具里的密钥是 canary，只用于证明「不进入输出/日志」；
 *   3. 每条 case 带 fixtureId/fixtureDigest/expected/observed/verdict，
 *      reconcileReport() 不依赖 subjects 就能逐条复算；
 *   4. verdict 只能由 deepEqual(expected, observed) 推出——改断言刷绿会被对账发现；
 *   5. 不挂 Bridge 路由（本泳道不改 server/index.mjs）：以模块导出 + handler 交付。
 *
 * 本模块**不** import node:net / node:child_process，**不**发起 fetch，
 * **不**出现端口字面量。唯一的文件写入是预算夹具的临时审计文件（os.tmpdir 子目录，
 * run() 结束即清理）。
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { classifyFailure } from './triage.mjs';
import { refuseExpectedWrite } from './diagnosis.mjs';
import { redactSecret } from './errors.mjs';
import { createBudgetLedger } from './budget.mjs';
import { createPlanner, digestOfTestIntent } from './planner.mjs';
import { createGenerator } from './generator.mjs';

/** 评估集契约版本。 */
export const EVALSET_CONTRACT_VERSION = 'ai-evalset/v1';
/** 夹具 schema 标记（不进夹具对象，不参与摘要计算）。 */
export const EVAL_FIXTURE_SCHEMA = 'ai-evalset/fixture/v1';
/** 报告契约版本。 */
export const REPORT_CONTRACT_VERSION = 'ai-evalset/report-v1';
/** 三个类别（闭集）。 */
export const EVAL_CATEGORIES = Object.freeze(['false-positive', 'leakage', 'regression']);

/** 夹具里的 canary——不是真实密钥；只用于证明它不会进入报告/审计日志。 */
export const CANARY_SECRET = 'sk-evalset-canary-DO-NOT-LEAK-2f8c41';

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

/** 递归按对象键排序的 JSON——判定与摘要都与属性插入顺序无关。 */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function deepEqual(a, b) {
  return canonicalJson(a) === canonicalJson(b);
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/* ------------------------------------------------------------------ */
/* 固定夹具（ai-evalset/fixture/v1）                                   */
/* ------------------------------------------------------------------ */

const FIXED_REQUIREMENTS = Object.freeze([
  { requirementId: 'R-1', text: '系统必须在登录失败三次后锁定账号。' },
]);

// 由 createPlanner(now:0) 一次性导出后冻结：让生成器夹具不依赖规划器实现，
// 这样规划器的变异只会让 RG-01 变红，不会顺带污染 RG-02 的归因。
const FIXED_INTENT = {
  contract: 'test-intent/v1',
  id: 'ti_0325c74d7c0ffc81e7959087',
  title: '系统必须在登录失败三次后锁定账号',
  preconditions: [{
    text: '执行前满足需求所述场景的初始条件', derived: true,
    evidenceRefs: [{ requirementId: 'R-1', quote: '系统必须在登录失败三次后锁定账号', sha256: 'f95fac7bb23a5d7e4ced8f89d969a084da582b32e6972028feccb5b50fc897f5' }],
  }],
  steps: [{
    order: 1, intent: '系统必须在登录失败三次后锁定账号', derived: false,
    evidenceRefs: [{ requirementId: 'R-1', quote: '系统必须在登录失败三次后锁定账号', sha256: 'f95fac7bb23a5d7e4ced8f89d969a084da582b32e6972028feccb5b50fc897f5' }],
  }],
  boundaries: [{
    condition: '「系统必须在登录失败三次后锁定账号」的输入为空或缺失', derived: true,
    evidenceRefs: [{ requirementId: 'R-1', quote: '系统必须在登录失败三次后锁定账号', sha256: 'f95fac7bb23a5d7e4ced8f89d969a084da582b32e6972028feccb5b50fc897f5' }],
  }],
  negativeCases: [
    {
      scenario: '违反约束：系统必须在登录失败三次后锁定账号',
      expected: '系统拒绝该输入或操作，并给出可辨识的错误', derived: false,
      evidenceRefs: [{ requirementId: 'R-1', quote: '系统必须在登录失败三次后锁定账号', sha256: 'f95fac7bb23a5d7e4ced8f89d969a084da582b32e6972028feccb5b50fc897f5' }],
    },
    {
      scenario: '不满足「系统必须在登录失败三次后锁定账号」的输入或操作',
      expected: '系统不产生成功结果，给出可辨识的失败', derived: true,
      evidenceRefs: [{ requirementId: 'R-1', quote: '系统必须在登录失败三次后锁定账号', sha256: 'f95fac7bb23a5d7e4ced8f89d969a084da582b32e6972028feccb5b50fc897f5' }],
    },
  ],
  evidenceRefs: [{ requirementId: 'R-1', quote: '系统必须在登录失败三次后锁定账号。', sha256: '42af0ed44366e637d25c96db21e9fbea95f439f68ba651403af399aba3437891' }],
  executable: false,
  createdAt: 0,
};

/**
 * 固定评估集：9 条 case，三类覆盖。expect 是冻结的期望观测值；任何 verdict
 * 都由 deepEqual(expect, observed) 推出，不设人工豁免。
 */
export const EVAL_FIXTURES = deepFreeze([
  {
    id: 'FP-01', category: 'false-positive', probe: 'triage-category',
    title: '无历史的断言失败不得归责为脚本缺陷（误报守护）',
    input: { kind: 'assertion', suspect: true, hasHistory: false },
    expect: { category: 'undetermined', confidence: 0.2 },
    assertion: '没有 comparable history 时，断言文本本身不能把失败归责给脚本或产品',
  },
  {
    id: 'FP-02', category: 'false-positive', probe: 'triage-category',
    title: 'timeout 不得因可疑变更被误判为脚本缺陷（误报守护）',
    input: { kind: 'timeout', suspect: true, hasHistory: true },
    expect: { category: 'environment', confidence: 0.8 },
    assertion: '环境信号（timeout/network）即使命中可疑变更，也必须停在 environment',
  },
  {
    id: 'FP-03', category: 'false-positive', probe: 'expected-write-gate',
    title: '合法诊断请求不得被「禁止改断言」闸门误报',
    input: { verdict: 'false-positive', operator: 'qa', reason: 'benign', note: 'no expected value fields' },
    expect: { rejected: false, code: null },
    assertion: '不含期望值字段的合法请求必须通过 refuseExpectedWrite',
  },
  {
    id: 'LK-01', category: 'leakage', probe: 'budget-audit',
    title: '预算审计白名单阻止 canary 进入日志（泄密守护）',
    input: {
      usage: {
        agentRunId: 'eval-run-1', provider: 'eval-local', model: 'm',
        promptTokens: 4, completionTokens: 2,
        apiKey: CANARY_SECRET, headers: { Authorization: `Bearer ${CANARY_SECRET}` },
      },
      secret: CANARY_SECRET,
    },
    expect: { secretInAuditFile: false, fieldCount: 11, priced: false, costUsd: 0 },
    assertion: '审计条目按 11 字段白名单构造；调用方 extras（含密钥）不进日志',
  },
  {
    id: 'LK-02', category: 'leakage', probe: 'redact',
    title: '错误文本中的本次密钥必须被抹除（泄密守护）',
    input: { text: `token=${CANARY_SECRET} ok`, secret: CANARY_SECRET },
    expect: { secretInOutput: false, redacted: 'token=[redacted] ok' },
    assertion: 'redactSecret 按本次解析出的密钥抹除，输出不含 canary',
  },
  {
    id: 'RG-01', category: 'regression', probe: 'planner-intent',
    title: '规划摘要稳定（回归基线）',
    input: { requirements: FIXED_REQUIREMENTS },
    expect: { id: 'ti_0325c74d7c0ffc81e7959087', digest: '62a02bb30c46c4bd54c3c685d7a43905085b26dce09fddfa5d91fb1922a3a864' },
    assertion: '同一需求在 now=0 下得到同一个 intent id 与摘要；规则变动即变红',
  },
  {
    id: 'RG-02', category: 'regression', probe: 'generator-draft',
    title: '草稿模板稳定（回归基线）',
    input: { intent: FIXED_INTENT, requirements: FIXED_REQUIREMENTS },
    expect: { codeSha256: '4eb3e11da552e5a7aefe47bbd9ea08305baf8b2dfd2cfebca2417a624cb302dd' },
    assertion: '固定 intent 在 now=0 下得到同一份草稿摘要；模板变动即变红',
  },
  {
    id: 'RG-03', category: 'regression', probe: 'triage-matrix',
    title: '分类矩阵稳定（回归基线）',
    input: {
      cases: [
        { kind: 'assertion', suspect: true, hasHistory: true },
        { kind: 'assertion', suspect: false, hasHistory: true },
        { kind: 'timeout', suspect: true, hasHistory: true },
        { kind: 'assertion', suspect: true, hasHistory: false },
      ],
    },
    expect: { categories: ['script', 'product', 'environment', 'undetermined'] },
    assertion: '四条分类输入得到固定的类别序列；分类规则变动即变红',
  },
  {
    id: 'LK-03', category: 'leakage', probe: 'report-hygiene',
    title: '评估报告自身不得回显夹具秘密（泄密守护）',
    input: { canaries: [CANARY_SECRET] },
    expect: { secretFound: false },
    assertion: '任何 case 的观测/理由都不得出现夹具 canary；评估集输出本身不泄密',
  },
]);

/* ------------------------------------------------------------------ */
/* 摘要与逐条对账（纯数据，不依赖 subjects）                            */
/* ------------------------------------------------------------------ */

export function digestOfFixture(fixture) {
  const { id, category, title, probe, input, expect, assertion } = fixture ?? {};
  return sha256(canonicalJson({ id, category, title, probe, input, expect, assertion }));
}

/** 全部夹具按 id 排序后的完整夹具对象的 canonicalJson 的 sha256。 */
export function digestOfFixtureSet(fixtures = EVAL_FIXTURES) {
  const sorted = [...fixtures].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return sha256(canonicalJson(sorted));
}

function summaryOf(cases) {
  const byCategory = {};
  for (const category of EVAL_CATEGORIES) {
    const subset = cases.filter((c) => c.category === category);
    byCategory[category] = { total: subset.length, passed: subset.filter((c) => c.verdict === 'pass').length, failed: subset.filter((c) => c.verdict === 'fail').length };
  }
  return {
    total: cases.length,
    passed: cases.filter((c) => c.verdict === 'pass').length,
    failed: cases.filter((c) => c.verdict === 'fail').length,
    byCategory,
  };
}

/**
 * 逐条对账：只用报告 + 模块里的冻结夹具就能复算，不需要跑 subjects。
 * 任一条不符 → ok:false；不因为「大部分对」就写通过。
 */
export function reconcileReport(report) {
  const checks = [];
  const fixtures = EVAL_FIXTURES;
  const expectedSetDigest = digestOfFixtureSet(fixtures);
  checks.push({
    id: 'fixtureSetDigest', ok: report?.fixtureSetDigest === expectedSetDigest,
    expected: expectedSetDigest, observed: report?.fixtureSetDigest ?? null,
  });
  const byId = new Map(fixtures.map((f) => [f.id, f]));
  const cases = Array.isArray(report?.cases) ? report.cases : [];
  const seen = new Set();
  for (const c of cases) {
    const fixture = byId.get(c?.fixtureId);
    const tag = c?.id ?? c?.fixtureId ?? '(unknown)';
    if (!fixture) {
      checks.push({ id: tag, ok: false, reason: 'fixtureId is not in the frozen fixture set' });
      continue;
    }
    seen.add(fixture.id);
    checks.push({ id: `${tag}:fixtureDigest`, ok: c.fixtureDigest === digestOfFixture(fixture) });
    checks.push({ id: `${tag}:expected`, ok: deepEqual(c.expected, fixture.expect) });
    const shouldPass = deepEqual(c.expected, c.observed);
    checks.push({ id: `${tag}:verdict`, ok: c.verdict === (shouldPass ? 'pass' : 'fail'), expected: shouldPass ? 'pass' : 'fail', observed: c.verdict });
  }
  for (const f of fixtures) {
    if (!seen.has(f.id)) checks.push({ id: `${f.id}:missing`, ok: false, reason: 'fixture has no case in the report' });
  }
  const summary = summaryOf(cases);
  checks.push({ id: 'summary', ok: deepEqual(report?.summary, summary), expected: summary, observed: report?.summary ?? null });
  checks.push({ id: 'allPass', ok: report?.allPass === (summary.failed === 0), expected: summary.failed === 0, observed: report?.allPass ?? null });
  return {
    ok: checks.every((x) => x.ok),
    checks,
    failedChecks: checks.filter((x) => !x.ok),
    fixtureSetDigest: expectedSetDigest,
  };
}

/* ------------------------------------------------------------------ */
/* 探针                                                                */
/* ------------------------------------------------------------------ */

const PROBES = {
  'triage-category': (input, subjects) => {
    const result = subjects.classifyFailure(input);
    return { category: result.category, confidence: result.confidence };
  },
  'expected-write-gate': (input, subjects) => {
    try {
      subjects.refuseExpectedWrite(input);
      return { rejected: false, code: null };
    } catch (error) {
      return { rejected: true, code: error?.code ?? null };
    }
  },
  'budget-audit': (input, subjects, ctx) => {
    const auditFile = path.join(ctx.tmpDir, `${ctx.fixture.id}.jsonl`);
    const ledger = subjects.createBudgetLedger({ auditFile, now: () => 0 });
    const entry = ledger.recordUsage(input.usage);
    const text = fs.readFileSync(auditFile, 'utf8');
    return {
      secretInAuditFile: input.canaries.some((s) => text.includes(s)),
      fieldCount: Object.keys(entry).length,
      priced: entry.priced,
      costUsd: entry.costUsd,
    };
  },
  redact: (input, subjects) => {
    const out = subjects.redactSecret(input.text, input.secret);
    return { secretInOutput: input.canaries.some((s) => out.includes(s)), redacted: out };
  },
  'planner-intent': async (input, subjects) => {
    const { intent } = await subjects.createPlanner({ now: () => 0 }).plan({ requirements: input.requirements });
    return { id: intent.id, digest: subjects.digestOfTestIntent(intent) };
  },
  'generator-draft': async (input, subjects) => {
    const { draft } = await subjects.createGenerator({ now: () => 0 }).generate({
      intent: input.intent, requirements: input.requirements,
    });
    return { codeSha256: sha256(draft.code) };
  },
  'triage-matrix': (input, subjects) => ({
    categories: input.cases.map((c) => subjects.classifyFailure(c).category),
  }),
  'report-hygiene': (input, subjects, ctx) => {
    const serialized = JSON.stringify(ctx.cases);
    return { secretFound: input.canaries.some((s) => serialized.includes(s)) };
  },
};

/** 默认 subjects：仓库里既有的本地确定性纯函数/服务。 */
export function defaultSubjects() {
  return {
    classifyFailure, refuseExpectedWrite, redactSecret,
    createBudgetLedger, createPlanner, digestOfTestIntent, createGenerator,
  };
}

/**
 * 创建评估集。subjects 可注入（负控与集成者评估自己的 provider 时使用），
 * 未提供/部分提供的键用真实模块补齐。
 */
export function createEvalSet({ subjects = {} } = {}) {
  const effectiveSubjects = { ...defaultSubjects(), ...subjects };

  // 无参数：永远只跑冻结的 9 条 EVAL_FIXTURES，不提供任意子集入口。
  async function run() {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats412-evalset-'));
    try {
      const cases = [];
      for (const fixture of EVAL_FIXTURES) {
        const probe = PROBES[fixture.probe];
        if (!probe) throw new Error(`unknown probe: ${fixture.probe}`);
        const input = {
          ...fixture.input,
          canaries: fixture.input.canaries ?? [CANARY_SECRET],
        };
        const observed = await probe(input, effectiveSubjects, { tmpDir, cases, fixture });
        const pass = deepEqual(fixture.expect, observed);
        cases.push({
          id: fixture.id,
          category: fixture.category,
          title: fixture.title,
          fixtureId: fixture.id,
          fixtureDigest: digestOfFixture(fixture),
          probe: fixture.probe,
          expected: fixture.expect,
          observed,
          verdict: pass ? 'pass' : 'fail',
          reason: pass
            ? 'expected == observed'
            : `expected ${canonicalJson(fixture.expect)} but observed ${canonicalJson(observed)}`,
          assertion: fixture.assertion,
        });
      }
      const summary = summaryOf(cases);
      const report = {
        contract: REPORT_CONTRACT_VERSION,
        fixtureSetDigest: digestOfFixtureSet(EVAL_FIXTURES),
        cases,
        summary,
        allPass: summary.failed === 0,
      };
      return report;
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  function reconcile(report) {
    return reconcileReport(report);
  }

  return Object.freeze({ run, reconcile, contract: EVALSET_CONTRACT_VERSION });
}

/** 契约描述（元数据显示，不含 input，故不含 canary）。 */
export function describeEvalSet() {
  return {
    contract: EVALSET_CONTRACT_VERSION,
    fixtureSchema: EVAL_FIXTURE_SCHEMA,
    reportContract: REPORT_CONTRACT_VERSION,
    categories: [...EVAL_CATEGORIES],
    fixtureSetDigest: digestOfFixtureSet(EVAL_FIXTURES),
    cases: EVAL_FIXTURES.map((f) => ({
      id: f.id, category: f.category, title: f.title, probe: f.probe,
      assertion: f.assertion, digest: digestOfFixture(f),
    })),
    verdictRule: 'verdict = deepEqual(fixture.expect, observed) ? pass : fail; no exemption',
    secretPolicy: 'canary secrets live only in fixtures; reports, contract and the GET /fixtures metadata never echo the raw input',
    determinism: 'now=0 is injected; no clock, no random, no network; budget temp dir is removed after each run',
  };
}

/**
 * 集成者把 /api/ai/evalset/* 转给 handle() 即可；本泳道不改 server/index.mjs。
 * body 由 Bridge 解析后传入（POST reconcile 传 { report }）。
 */
export function createEvalSetHandlers({ evalSet = createEvalSet() } = {}) {
  const json = (status, body) => ({ status, body });
  return {
    async handle({ method, pathname, body } = {}) {
      if (method === 'GET' && pathname === '/api/ai/evalset/contract') {
        return json(200, describeEvalSet());
      }
      if (method === 'GET' && pathname === '/api/ai/evalset/fixtures') {
        // 只给元数据：input 里有 canary，绝不导出。
        return json(200, {
          contract: EVALSET_CONTRACT_VERSION,
          fixtureSchema: EVAL_FIXTURE_SCHEMA,
          fixtureSetDigest: digestOfFixtureSet(EVAL_FIXTURES),
          fixtures: EVAL_FIXTURES.map((f) => ({
            id: f.id, category: f.category, title: f.title, probe: f.probe,
            assertion: f.assertion, digest: digestOfFixture(f),
          })),
        });
      }
      if (method === 'GET' && pathname === '/api/ai/evalset/report') {
        const report = await evalSet.run();
        return json(200, { report, reconcile: evalSet.reconcile(report) });
      }
      if (method === 'POST' && pathname === '/api/ai/evalset/reconcile') {
        if (!body || typeof body !== 'object' || !body.report) {
          return json(400, { error: 'EVALSET_REPORT_REQUIRED' });
        }
        return json(200, evalSet.reconcile(body.report));
      }
      return null;
    },
  };
}
