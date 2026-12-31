/**
 * ATS-TMS / ai-test-tms/v1 -- competitor-derived analytics, PURE core.
 *
 * Only `node:crypto` (via ./model.mjs) is used: no fs, child_process, network,
 * wall clock or cloud LLM call. Every output is deterministic and carries a
 * canonicalJson SHA-256 digest so a human reviewer can recompute it offline.
 *
 * Feature provenance (docs/83-COMPETITOR-FEATURES.md):
 *   compareRuns         <- Allure TestOps launch comparison / Delta matrix
 *   analyzeStability    <- Allure Report test-stability + TestOps `flaky = true`
 *   analyzeCoverageGaps <- Testmo Gap Analyzer / TestRail Coverage Check (local, deterministic)
 *   prioritizeCases     <- TestRail AI Test Prioritization (explainable + manual override)
 *   buildRerunPlan      <- Cypress Cloud Re-run Optimization (anchor run, only failed)
 *   handleMcpJsonRpc    <- Allure/Testmo/TestRail MCP (local read-only subset)
 *
 * Governance: read paths never mutate; buildRerunPlan requires a named human
 * actor and the MCP endpoint exposes READ-ONLY tools exclusively.
 */
import {
  canonicalJson, digestOf, createPlan, replayAudit, computeReleaseReadiness,
  computeTrend, requireHuman, fail, obj, str, arr, RESULT_STATUS,
} from './model.mjs';
import { TMS_CONTRACT_VERSION } from './contract.mjs';

const MAX_ROWS = 50000;
const RERUN_MODES = Object.freeze(['failed-tests', 'failed-suites', 'all']);
const NOT_PASSED = new Set(['failed', 'blocked']);
const FAILING_STATUS = new Set(['failed', 'blocked']);
const TIERS = Object.freeze(['Very High', 'High', 'Medium', 'Low', 'Very Low']);

export { RERUN_MODES, TIERS };

const rowsOf = (v, name) => arr(v, name, { max: MAX_ROWS });
const shortStr = (v, name, opts) => str(v, name, { max: 400, ...opts });
function orderedResults(results) {
  return rowsOf(results, 'results').map((r, index) => ({ r: obj(r, 'result'), index }));
}
/** Last recorded status per case uid, preserving insertion order for tie-breaks. */
function latestByUid(results) {
  const map = new Map();
  for (const { r, index } of orderedResults(results)) {
    const uid = String(r.uid ?? '');
    if (!uid) continue;
    const prev = map.get(uid);
    const at = String(r.recordedAt ?? '');
    if (!prev || at > prev.at || (at === prev.at && index > prev.index)) {
      map.set(uid, { uid, status: String(r.status ?? ''), planId: String(r.planId ?? ''), at, index, result: r });
    }
  }
  return map;
}
function sortedByUid(map) {
  return [...map.values()].sort((a, b) => a.uid.localeCompare(b.uid));
}
function titleOf(cases, uid) {
  const c = cases.get(uid);
  return c ? String(c.title ?? uid) : uid;
}
function suiteOf(c) {
  return String(c?.suite || (c?.file || '根目录').split(/[\\/]/).slice(0, -1).join('/') || '根目录');
}

/* ------------------------------------------------------------------ *
 * 1 · Launch comparison / Delta matrix (Allure TestOps 26.3.1.1)
 * ------------------------------------------------------------------ */
export function compareRuns({ from = [], to = [], cases = [], changesOnly = false } = {}) {
  const before = latestByUid(from);
  const after = latestByUid(to);
  const caseMap = new Map(rowsOf(cases, 'cases').map(c => [String(c?.uid ?? ''), obj(c, 'case')]));
  const uids = [...new Set([...before.keys(), ...after.keys()])].sort((a, b) => a.localeCompare(b));
  const rows = [];
  for (const uid of uids) {
    const a = before.get(uid);
    const b = after.get(uid);
    const fromStatus = a?.status || 'absent';
    const toStatus = b?.status || 'absent';
    let transition;
    if (!a) transition = 'new';
    else if (!b) transition = 'removed';
    else if (fromStatus !== 'passed' && toStatus === 'passed') transition = 'fixed';
    else if (fromStatus === 'passed' && RESULT_STATUS.includes(toStatus) && toStatus !== 'passed') transition = 'regressed';
    else if (fromStatus === 'failed' && toStatus === 'failed') transition = 'still-failed';
    else if (fromStatus === toStatus) transition = (toStatus === 'passed' ? 'still-passed' : 'unchanged');
    else transition = 'changed';
    rows.push({
      uid, title: titleOf(caseMap, uid),
      fromStatus, toStatus, transition,
      // changesOnly shows status changes between two comparable runs, not
      // case-set additions/removals.
      changed: ['regressed', 'fixed', 'changed'].includes(transition),
      fromPlanId: a?.planId || '', toPlanId: b?.planId || '',
    });
  }
  const count = t => rows.filter(r => r.transition === t).length;
  const newFailed = rows.filter(r => r.transition === 'new' && FAILING_STATUS.has(r.toStatus)).length;
  const summary = {
    total: rows.length,
    new: count('new'), newFailed, fixed: count('fixed'), regressed: count('regressed'),
    stillFailed: count('still-failed'),
    stillPassed: count('still-passed'), changed: count('changed'),
    removed: count('removed'), unchanged: count('unchanged'),
    changedTotal: rows.filter(r => r.changed).length,
  };
  // Regression summary mirrors Allure's regression-level view: newly broken,
  // recovered, and failures carried forward from the anchor run. A new passing
  // case is an addition, not a regression.
  const introduced = summary.regressed + newFailed;
  const regressionSummary = {
    introduced,
    fixed: summary.fixed,
    carried: summary.stillFailed,
    netStatusChange: summary.fixed - introduced,
    regressions: rows.filter(r => r.transition === 'regressed' || (r.transition === 'new' && FAILING_STATUS.has(r.toStatus))).map(r => r.uid),
  };
  const visible = changesOnly ? rows.filter(r => r.changed) : rows;
  const body = {
    contract: TMS_CONTRACT_VERSION, changesOnly: Boolean(changesOnly),
    rows: visible, summary, regressionSummary, digest: digestOf({ rows }),
  };
  return body;
}

/* ------------------------------------------------------------------ *
 * 2 · Stability marks / flaky detection (Allure Report + TestOps)
 * ------------------------------------------------------------------ */
function normalizeStatus(status) {
  if (status === 'passed') return 'passed';
  if (status === 'failed' || status === 'blocked') return 'failed';
  return null; // skipped / untested / retest / absent do not drive stability
}
export function analyzeStability(results, { window = 10, retryThreshold = 0.1, maxConsecutive = 5 } = {}) {
  const w = Number(window);
  const th = Number(retryThreshold);
  const mc = Number(maxConsecutive);
  if (!Number.isInteger(w) || w < 2 || w > 100) fail('TMS_INVALID_INPUT', 'window must be an integer in [2, 100]');
  if (!Number.isFinite(th) || th < 0 || th > 1) fail('TMS_INVALID_INPUT', 'retryThreshold must be in [0, 1]');
  if (!Number.isInteger(mc) || mc < 2 || mc > 50) fail('TMS_INVALID_INPUT', 'maxConsecutive must be an integer in [2, 50]');

  const groups = new Map();
  for (const { r, index } of orderedResults(results)) {
    const uid = String(r.uid ?? '');
    if (!uid) continue;
    if (!groups.has(uid)) groups.set(uid, []);
    groups.get(uid).push({ r, index });
  }
  const cases = [];
  for (const [uid, list] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    list.sort((a, b) => String(a.r.recordedAt ?? '').localeCompare(String(b.r.recordedAt ?? '')) || a.index - b.index);
    const recent = list.slice(-w);
    // One final status per launch (planId when available), Allure-style.
    const finalByLaunch = new Map();
    for (const item of recent) {
      const key = String(item.r.planId ?? '') || String(item.r.recordedAt ?? '') || String(item.index);
      const prev = finalByLaunch.get(key);
      if (!prev || item.index > prev.index) finalByLaunch.set(key, item.r);
    }
    const statuses = [...finalByLaunch.values()].map(r => normalizeStatus(r.status)).filter(Boolean);
    let changes = 0, streak = 0, prev = null;
    for (const s of statuses) {
      if (prev !== null && s !== prev) { changes++; streak = 1; }
      else streak++;
      if (streak >= mc) changes = 0;
      prev = s;
    }
    const flakyByStatusChanges = changes >= 2;

    // Only actual retries (attempts > 1) or an explicit reporter flaky flag
    // count toward the retry failure rate. A single deterministic failure with
    // attempts=1 is a real failure, NOT flakiness.
    let attemptsTotal = 0, attemptsFailed = 0;
    for (const { r } of recent) {
      const attempts = Math.max(1, Math.floor(Number(r.attempts ?? 1) || 1));
      const retries = Math.max(0, attempts - 1);
      if (retries === 0 && r.flaky !== true) continue;
      attemptsTotal += Math.max(1, retries);
      if (r.flaky === true || FAILING_STATUS.has(r.status)) {
        attemptsFailed += Math.max(1, retries);
      }
    }
    const retryFailureRate = attemptsTotal ? Number((attemptsFailed / attemptsTotal).toFixed(4)) : 0;
    const flakyByRetryRate = attemptsFailed > 0 && retryFailureRate > th;
    const flaky = flakyByStatusChanges || flakyByRetryRate;

    const marks = [];
    if (flaky) marks.push('Flaky');
    if (attemptsFailed > 0) marks.push('Retried');
    if (recent.length === 1) marks.push('New');
    if (statuses.length >= 2 && statuses.at(-2) === 'failed' && statuses.at(-1) === 'passed') marks.push('Fixed');
    if (statuses.length >= 2 && statuses.at(-2) === 'passed' && statuses.at(-1) === 'failed') marks.push('Regressed');
    const reasons = [];
    if (flakyByStatusChanges) reasons.push(`status changed ${changes} times in last ${statuses.length} runs`);
    if (flakyByRetryRate) reasons.push(`retry failure rate ${retryFailureRate} > ${th}`);
    const entry = {
      uid, flaky, marks, reasons,
      runs: statuses.length, statusChanges: changes,
      retryFailureRate,
      statuses: statuses.slice(-w),
    };
    cases.push(entry);
  }
  const flakyCaseUids = cases.filter(c => c.flaky).map(c => c.uid);
  const marksCount = {};
  for (const c of cases) for (const m of c.marks) marksCount[m] = (marksCount[m] || 0) + 1;
  const body = {
    contract: TMS_CONTRACT_VERSION,
    window: w, retryThreshold: th, maxConsecutive: mc,
    cases,
    summary: { total: cases.length, flaky: flakyCaseUids.length, flakyCaseUids, marks: marksCount },
    digest: digestOf({ cases }),
  };
  return body;
}

/* ------------------------------------------------------------------ *
 * 3 · Coverage gap analysis (Testmo Gap Analyzer, local deterministic)
 * ------------------------------------------------------------------ */
export function analyzeCoverageGaps({ requirements = [], cases = [], results = [], defects = [] } = {}) {
  const reqs = rowsOf(requirements, 'requirements').map(r => obj(r, 'requirement'));
  const cs = rowsOf(cases, 'cases').map(c => obj(c, 'case'));
  const rs = rowsOf(results, 'results').map(r => obj(r, 'result'));
  const ds = rowsOf(defects, 'defects').map(d => obj(d, 'defect'));
  const active = cs.filter(c => !c.archived);
  const resultsByUid = new Map();
  for (const r of rs) {
    const u = String(r.uid ?? '');
    if (!resultsByUid.has(u)) resultsByUid.set(u, []);
    resultsByUid.get(u).push(r);
  }
  const defectsByUid = new Map();
  for (const d of ds) {
    if (['closed', 'wontfix'].includes(d.status)) continue;
    for (const u of d.linkedUids || []) {
      if (!defectsByUid.has(u)) defectsByUid.set(u, []);
      defectsByUid.get(u).push(d.id);
    }
  }
  const gaps = [];
  const add = (kind, severity, target, detail, suggestion) =>
    gaps.push({ kind, severity, target, detail, suggestion });

  const linkedUids = new Set();
  const coveredByUnexecutedReq = new Set();
  for (const req of reqs) {
    const rid = String(req.uid ?? req.id ?? '');
    if (!rid) continue;
    const linked = active.filter(c =>
      (c.refs || []).includes(rid) || (Array.isArray(req.testUids) && req.testUids.includes(c.uid)));
    for (const c of linked) linkedUids.add(c.uid);
    const approved = linked.filter(c => c.reviewStatus === 'approved');
    const executed = linked.filter(c => (resultsByUid.get(c.uid) || []).length > 0);
    const failed = linked.filter(c => (resultsByUid.get(c.uid) || []).some(r => r.status === 'failed'));
    const openDefects = linked.flatMap(c => defectsByUid.get(c.uid) || []);
    if (!linked.length) {
      add('uncovered-requirement', 'critical', rid,
        `${rid} 无关联用例`, '人工补充引用该需求的已审用例，或确认需求范围变更');
    } else if (!approved.length) {
      add('unapproved-coverage', 'major', rid,
        `${rid} 关联 ${linked.length} 条用例，但无 approved 用例`, '由不同人工审阅者完成用例审批');
    } else if (!executed.length) {
      for (const c of approved) coveredByUnexecutedReq.add(c.uid);
      add('unexecuted-requirement', 'major', rid,
        `${rid} 已审用例尚未产生执行结果`, '纳入回归计划并摄入 JUnit/人工结果');
    } else if (failed.length || openDefects.length) {
      add('failing-requirement', 'major', rid,
        `${rid} 存在失败用例 ${failed.length} / 未关闭缺陷 ${openDefects.length}`, '核对失败聚类与缺陷裁定后决定是否放行');
    }
  }
  if (reqs.length) {
    for (const c of active) {
      if (!linkedUids.has(c.uid)) {
        add('orphan-case', 'minor', c.uid,
          `用例 ${c.uid} 未关联任何本地需求`, '补充 refs 或确认该用例属于非需求驱动探索测试');
      }
    }
  }
  for (const c of active.filter(c => c.reviewStatus === 'approved')) {
    if (!coveredByUnexecutedReq.has(c.uid) && !(resultsByUid.get(c.uid) || []).length) {
      add('untested-approved-case', 'minor', c.uid,
        `已审用例 ${c.uid} 从未执行`, '优先纳入下次回归计划');
    }
  }
  gaps.sort((a, b) => a.severity.localeCompare(b.severity) || a.kind.localeCompare(b.kind) || a.target.localeCompare(b.target));
  const count = k => gaps.filter(g => g.kind === k).length;
  const covered = reqs.filter(r => {
    const rid = String(r.uid ?? r.id ?? '');
    return active.some(c => (c.refs || []).includes(rid) || (Array.isArray(r.testUids) && r.testUids.includes(c.uid)));
  }).length;
  const approvedCovered = reqs.filter(r => {
    const rid = String(r.uid ?? r.id ?? '');
    return active.some(c => c.reviewStatus === 'approved' &&
      ((c.refs || []).includes(rid) || (Array.isArray(r.testUids) && r.testUids.includes(c.uid))));
  }).length;
  const body = {
    contract: TMS_CONTRACT_VERSION,
    gaps,
    summary: {
      requirements: reqs.length, covered, approvedCovered,
      coverageRate: reqs.length ? Number((covered / reqs.length).toFixed(4)) : 0,
      approvedCoverageRate: reqs.length ? Number((approvedCovered / reqs.length).toFixed(4)) : 0,
      gapCount: gaps.length,
      byKind: {
        'uncovered-requirement': count('uncovered-requirement'),
        'unapproved-coverage': count('unapproved-coverage'),
        'unexecuted-requirement': count('unexecuted-requirement'),
        'failing-requirement': count('failing-requirement'),
        'orphan-case': count('orphan-case'),
        'untested-approved-case': count('untested-approved-case'),
      },
    },
    digest: digestOf({ gaps }),
  };
  return body;
}

/* ------------------------------------------------------------------ *
 * 4 · Explainable risk prioritization (TestRail prioritization, local)
 * ------------------------------------------------------------------ */
const PRIORITY_W = { P0: 40, P1: 30, P2: 20, P3: 10 };
const SEVERITY_W = { critical: 20, major: 12, minor: 6, trivial: 2 };
function tierOf(score) {
  if (score >= 75) return 'Very High';
  if (score >= 55) return 'High';
  if (score >= 35) return 'Medium';
  if (score >= 15) return 'Low';
  return 'Very Low';
}

export function prioritizeCases({ cases = [], results = [], defects = [], stability = null, overrides = {} } = {}) {
  const cs = rowsOf(cases, 'cases').map(c => obj(c, 'case')).filter(c => !c.archived);
  const rs = rowsOf(results, 'results').map(r => obj(r, 'result'));
  const ds = rowsOf(defects, 'defects').map(d => obj(d, 'defect'));
  const ov = obj(overrides, 'overrides');
  const byUid = new Map();
  for (const [index, r] of rs.entries()) {
    const u = String(r.uid ?? '');
    if (!byUid.has(u)) byUid.set(u, []);
    byUid.get(u).push({ r, index });
  }
  for (const list of byUid.values()) {
    list.sort((a, b) => String(a.r.recordedAt ?? '').localeCompare(String(b.r.recordedAt ?? '')) || a.index - b.index);
  }
  const defectsByUid = new Map();
  for (const d of ds) {
    if (['closed', 'wontfix'].includes(d.status)) continue;
    for (const u of d.linkedUids || []) defectsByUid.set(u, (defectsByUid.get(u) || 0) + 1);
  }
  const flakySet = new Set(stability?.summary?.flakyCaseUids || []);
  const items = cs.map(c => {
    const uid = String(c.uid ?? '');
    const hist = (byUid.get(uid) || []).slice(-10).map(x => x.r);
    const last = hist.length ? hist[hist.length - 1] : null;
    const reasons = [];
    const add = (label, weight) => { if (weight) reasons.push({ factor: label, weight }); };
    const pw = PRIORITY_W[c.priority] ?? 10;
    const sw = SEVERITY_W[c.severity] ?? 2;
    add('priority:' + (c.priority || 'P3'), pw);
    add('severity:' + (c.severity || 'trivial'), sw);
    const defectCount = Math.min(3, defectsByUid.get(uid) || 0);
    add('open-defects', defectCount * 12);
    const statusW = last?.status === 'failed' ? 25 : last?.status === 'blocked' ? 15
      : ['skipped', 'retest'].includes(last?.status) ? 8 : 0;
    add('last-status:' + (last?.status || 'untested'), statusW);
    const recentFailures = Math.min(5, hist.filter(r => ['failed', 'blocked'].includes(r.status)).length);
    add('recent-failures', recentFailures * 3);
    const isFlaky = flakySet.has(uid) || hist.some(r => r.flaky === true);
    add('flaky', isFlaky ? 15 : 0);
    add('never-executed', hist.length ? 0 : 5);
    const score = Math.min(100, reasons.reduce((n, x) => n + x.weight, 0));
    const o = obj(ov[uid] || {}, `overrides.${uid}`);
    const overridden = o.tier !== undefined || o.rank !== undefined;
    if (overridden && o.tier !== undefined && !(TIERS.includes(o.tier))) {
      fail('TMS_INVALID_INPUT', `overrides.${uid}.tier invalid`);
    }
    if (o.rank !== undefined && (!Number.isInteger(o.rank) || o.rank < 1)) {
      fail('TMS_INVALID_INPUT', `overrides.${uid}.rank must be a positive integer`);
    }
    return {
      uid, title: String(c.title ?? uid), suite: suiteOf(c),
      priority: c.priority || 'P3', severity: c.severity || 'trivial',
      score, tier: o.tier || tierOf(score), reasons,
      flaky: isFlaky, overridden,
      manualRank: o.rank ?? null, manualNote: str(o.reason ?? '', `overrides.${uid}.reason`, { required: false, max: 400 }),
    };
  });
  items.sort((a, b) => {
    if (a.manualRank !== null || b.manualRank !== null) {
      const ra = a.manualRank ?? Number.MAX_SAFE_INTEGER;
      const rb = b.manualRank ?? Number.MAX_SAFE_INTEGER;
      if (ra !== rb) return ra - rb;
    }
    return b.score - a.score || a.uid.localeCompare(b.uid);
  });
  items.forEach((it, i) => { it.rank = i + 1; });
  const tierCounts = Object.fromEntries(TIERS.map(t => [t, items.filter(i => i.tier === t).length]));
  const body = {
    contract: TMS_CONTRACT_VERSION,
    algorithm: 'deterministic-risk-v1',
    explainable: true, manualOverride: true,
    items,
    summary: { total: items.length, tierCounts, overriddenCount: items.filter(i => i.overridden).length },
    digest: digestOf({ items }),
  };
  return body;
}

/* ------------------------------------------------------------------ *
 * 5 · Re-run optimization (Cypress Cloud anchor-run semantics)
 * ------------------------------------------------------------------ */
export function buildRerunPlan(plan, results, input = {}) {
  const { cases = [], rerunGroup = '', timestamp, name } = input;
  const mode = input.rerunAll === true ? 'all' : (input.mode || 'failed-tests');
  const p = obj(plan, 'plan');
  const who = requireHuman(input);
  if (!RERUN_MODES.includes(mode)) fail('TMS_INVALID_INPUT', `mode must be one of ${RERUN_MODES.join(', ')}`);
  const group = str(rerunGroup, 'rerunGroup', { required: false, max: 120 });
  const caseMap = new Map(rowsOf(cases, 'cases').map(c => [String(c?.uid ?? ''), obj(c, 'case')]));
  const latest = latestByUid(rowsOf(results, 'results').filter(r => String(r.planId ?? '') === p.id));
  const failedUids = [...latest.values()]
    .filter(x => NOT_PASSED.has(x.status))
    .map(x => x.uid).sort((a, b) => a.localeCompare(b));
  const failedSuites = new Set(failedUids.map(u => suiteOf(caseMap.get(u))));
  const planUids = [...new Set(arr(p.caseUids, 'plan.caseUids', { max: 5000 }).map(u => str(u, 'caseUid', { max: 200 })))].sort();
  const selectedUids = mode === 'all' ? planUids
    : mode === 'failed-suites'
      ? planUids.filter(u => failedSuites.has(suiteOf(caseMap.get(u))))
      : failedUids.filter(u => planUids.includes(u));
  const excludedUids = planUids.filter(u => !selectedUids.includes(u));
  const label = mode === 'all' ? '完整重跑' : mode === 'failed-suites' ? '仅失败套件' : '仅失败用例';
  const anchorLatestAt = [...latest.values()].reduce(
    (max, x) => String(x.result?.recordedAt ?? '') > max ? String(x.result.recordedAt) : max, '');
  const next = createPlan({
    name: str(name, 'name', { required: false, max: 200 }) || `${p.name} · ${label}`,
    milestone: p.milestone || '', environment: p.environment || 'local', build: p.build || '',
    caseUids: selectedUids, actor: who, timestamp, rerunGroup: group,
    id: `plan_rerun_${digestOf({
      anchorPlanId: p.id, rerunGroup: group, mode, selectedUids, anchorLatestAt,
      actor: who, timestamp: timestamp ?? null, name: name ?? null,
    }).slice(0, 24)}`,
  });
  const rerun = {
    anchorPlanId: p.id, rerunGroup: group, mode, label,
    selectedUids, excludedUids, excludedCount: excludedUids.length,
    failedUids, failedSuites: [...failedSuites].sort(),
    anchorStatus: Object.fromEntries([...latest.values()].map(x => [x.uid, x.status])),
  };
  return { plan: next, rerun, digest: digestOf({ plan: next, rerun }) };
}

/* ------------------------------------------------------------------ *
 * 6 · Local read-only MCP JSON-RPC (Allure / Testmo / TestRail MCP)
 * ------------------------------------------------------------------ */
export const MCP_TOOLS = Object.freeze([
  { name: 'tms_state', description: '读取本地 TMS 用例、计划、结果、缺陷与审计复演状态（只读）', inputSchema: { type: 'object', properties: {} } },
  { name: 'tms_compare', description: '对比两个计划的回归差异（Allure Delta matrix 风格）', inputSchema: { type: 'object', required: ['from', 'to'], properties: { from: { type: 'string' }, to: { type: 'string' }, changesOnly: { type: 'boolean' } } } },
  { name: 'tms_stability', description: '按 Allure 稳定性算法计算 flaky 标记与理由', inputSchema: { type: 'object', properties: { flakyOnly: { type: 'boolean' }, window: { type: 'integer' } } } },
  { name: 'tms_gaps', description: '本地需求覆盖缺口分析（确定性，不调用云端模型）', inputSchema: { type: 'object', properties: {} } },
  { name: 'tms_prioritize', description: '按历史风险给出可解释的执行优先级并保留人工覆写位', inputSchema: { type: 'object', properties: {} } },
  { name: 'tms_readiness', description: '发布就绪度分量与可复算公式', inputSchema: { type: 'object', properties: {} } },
  { name: 'tms_trend', description: '按计划或日期聚合的历史通过率趋势', inputSchema: { type: 'object', properties: { bucket: { type: 'string', enum: ['run', 'day'] } } } },
  { name: 'tms_audit', description: '读取追加式人工操作审计链与复演结果', inputSchema: { type: 'object', properties: {} } },
]);
const MCP_TOOL_NAMES = new Set(MCP_TOOLS.map(t => t.name));
/** HTTP status for a JSON-RPC response: governance refusals are 403, not 200. */
export function mcpHttpStatus(response) {
  if (response?.error?.data?.code === 'TMS_HUMAN_ONLY_REQUIRED') return 403;
  if (response?.error?.data?.code === 'TMS_UNKNOWN_PLAN') return 404;
  return 200;
}

export function handleMcpJsonRpc(request, { store, requirementsFor, projectId = '', serverVersion = 'local' } = {}) {
  const r = obj(request, 'jsonrpc');
  if (r.jsonrpc !== '2.0' || typeof r.method !== 'string') {
    fail('TMS_INVALID_INPUT', 'jsonrpc=2.0 and method are required');
  }
  const id = r.id === undefined ? null : r.id;
  const ok = result => ({ jsonrpc: '2.0', id, result });
  const rpcErr = (code, message, data = {}) => ({ jsonrpc: '2.0', id, error: { code, message, data } });
  if (r.method === 'initialize') {
    return ok({
      protocolVersion: '2026-06-18',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'ai-test-studio-local-tms', version: serverVersion },
      readOnly: true, localFirst: true, humanOnlyMutations: true,
    });
  }
  if (r.method === 'notifications/initialized') return ok({});
  if (r.method === 'tools/list') return ok({ tools: MCP_TOOLS });
  if (r.method !== 'tools/call') return rpcErr(-32601, `method not found: ${r.method}`);

  const params = obj(r.params, 'params');
  const tool = str(params.name, 'name', { max: 100 });
  if (!MCP_TOOL_NAMES.has(tool)) {
    // Never expose mutating tools or auto-approved shortcuts through MCP.
    return rpcErr(-32003, 'TMS_HUMAN_ONLY_REQUIRED: MCP is strictly read-only', { code: 'TMS_HUMAN_ONLY_REQUIRED', tool });
  }
  try {
    const args = obj(params.arguments || {}, 'arguments');
    const state = store.load();
    const reqs = typeof requirementsFor === 'function' && projectId ? (requirementsFor(projectId) || []) : [];
    let payload;
    switch (tool) {
      case 'tms_state':
        payload = { ...state, auditCheck: replayAudit(state.audit) };
        break;
      case 'tms_compare': {
        const from = shortStr(args.from, 'from');
        const to = shortStr(args.to, 'to');
        for (const pid of [from, to]) {
          if (!state.plans.some(p => p.id === pid)) fail('TMS_UNKNOWN_PLAN', `unknown plan ${pid}`);
        }
        payload = compareRuns({
          from: state.results.filter(x => x.planId === from),
          to: state.results.filter(x => x.planId === to),
          cases: state.cases, changesOnly: args.changesOnly === true,
        });
        break;
      }
      case 'tms_stability': {
        const s = analyzeStability(state.results, args.window ? { window: args.window } : {});
        payload = args.flakyOnly === true ? { ...s, cases: s.cases.filter(c => c.flaky) } : s;
        break;
      }
      case 'tms_gaps':
        payload = analyzeCoverageGaps({ requirements: reqs, cases: state.cases, results: state.results, defects: state.defects });
        break;
      case 'tms_prioritize': {
        const stability = analyzeStability(state.results);
        payload = prioritizeCases({
          cases: state.cases, results: state.results, defects: state.defects,
          stability, overrides: state.priorityOverrides || {},
        });
        break;
      }
      case 'tms_readiness':
        payload = computeReleaseReadiness({ requirements: reqs, cases: state.cases, results: state.results, defects: state.defects });
        break;
      case 'tms_trend':
        payload = computeTrend(state.results, { bucket: args.bucket === 'day' ? 'day' : 'run' });
        break;
      case 'tms_audit':
        payload = { entries: state.audit, check: replayAudit(state.audit) };
        break;
      default:
        return rpcErr(-32003, 'TMS_HUMAN_ONLY_REQUIRED', { code: 'TMS_HUMAN_ONLY_REQUIRED' });
    }
    return ok({
      content: [{ type: 'text', text: canonicalJson(payload) ?? 'null' }],
      structuredContent: payload,
      isError: false,
    });
  } catch (e) {
    return rpcErr(e?.code === 'TMS_UNKNOWN_PLAN' ? -32004 : -32602,
      String(e?.message || 'invalid MCP arguments').slice(0, 300), { code: e?.code || 'TMS_INVALID_INPUT' });
  }
}
