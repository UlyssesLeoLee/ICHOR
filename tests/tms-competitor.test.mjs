/**
 * ATS-TMS / ai-test-tms/v1 -- competitor-derived analytics, pure-core tests.
 *
 * Covers deterministic regression delta, Allure-style stability marks, local
 * coverage gaps, explainable prioritization with human override, Cypress-style
 * anchor rerun, and the strictly read-only local MCP endpoint.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareRuns, analyzeStability, analyzeCoverageGaps, prioritizeCases,
  buildRerunPlan, handleMcpJsonRpc, MCP_TOOLS, mcpHttpStatus,
} from '../server/tms/competitor.mjs';
import { replayAudit, requireHuman } from '../server/tms/model.mjs';
import { createTmsStore } from '../server/tms/store.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HUMAN = { actor: 'alice-qa', timestamp: '2026-12-30T00:00:00.000Z' };
const CASES = [
  { uid: 'c1', title: '登录', suite: 'auth', priority: 'P0', severity: 'critical', refs: ['REQ-1'], reviewStatus: 'approved' },
  { uid: 'c2', title: '登出', suite: 'auth', priority: 'P2', severity: 'minor', refs: ['REQ-1'], reviewStatus: 'draft' },
  { uid: 'c3', title: '搜索', suite: 'search', priority: 'P1', severity: 'major', refs: ['REQ-4'], reviewStatus: 'draft' },
  { uid: 'c4', title: '结账', suite: 'pay', priority: 'P1', severity: 'major', refs: ['REQ-2'], reviewStatus: 'approved' },
  { uid: 'c5', title: '探索入口', suite: 'misc', priority: 'P3', severity: 'trivial', refs: [], reviewStatus: 'draft' },
];
const res = (planId, uid, status, at, extra = {}) =>
  ({ planId, uid, status, recordedAt: at, recordedBy: 'alice-qa', attempts: 1, ...extra });

test('TMS-C01: compareRuns computes Allure-style delta and regression summary', () => {
  const from = [
    res('p1', 'c1', 'passed', '2026-12-29T00:00:00Z'),
    res('p1', 'c2', 'passed', '2026-12-29T00:00:00Z'),
    res('p1', 'c3', 'failed', '2026-12-29T00:00:00Z'),
  ];
  const to = [
    res('p2', 'c1', 'failed', '2026-12-30T00:00:00Z'),
    res('p2', 'c2', 'passed', '2026-12-30T00:00:00Z'),
    res('p2', 'c3', 'passed', '2026-12-30T00:00:00Z'),
    res('p2', 'c4', 'failed', '2026-12-30T00:00:00Z'),
  ];
  const out = compareRuns({ from, to, cases: CASES });
  assert.deepEqual(Object.fromEntries(out.rows.map(r => [r.uid, r.transition])), {
    c1: 'regressed', c2: 'still-passed', c3: 'fixed', c4: 'new',
  });
  // A newly failing case is a regression; a new passing case is an addition.
  assert.equal(out.summary.new, 1);
  assert.equal(out.summary.newFailed, 1);
  assert.equal(out.summary.changedTotal, 2);
  assert.equal(out.regressionSummary.introduced, 2);
  assert.equal(out.regressionSummary.fixed, 1);
  assert.equal(out.regressionSummary.netStatusChange, -1);
  assert.deepEqual(out.regressionSummary.regressions, ['c1', 'c4']);
  const only = compareRuns({ from, to, cases: CASES, changesOnly: true });
  assert.equal(only.rows.length, 2);
  assert.equal(only.digest, out.digest);
  assert.deepEqual(compareRuns({ from, to, cases: CASES }), out);
  const newPass = compareRuns({
    from: [res('p1', 'c1', 'passed', '2026-12-29T00:00:00Z')],
    to: [res('p1', 'c1', 'passed', '2026-12-29T00:00:00Z'), res('p2', 'c2', 'passed', '2026-12-30T00:00:00Z')],
    cases: CASES,
  });
  assert.equal(newPass.regressionSummary.introduced, 0);
  assert.deepEqual(newPass.regressionSummary.regressions, []);
  const carried = compareRuns({
    from: [res('p1', 'c1', 'failed', '2026-12-29T00:00:00Z')],
    to: [res('p2', 'c1', 'failed', '2026-12-30T00:00:00Z')],
    cases: CASES,
  });
  assert.equal(carried.rows[0].transition, 'still-failed');
  assert.equal(carried.summary.stillFailed, 1);
  assert.equal(compareRuns({
    from: [res('p1', 'c1', 'failed', '2026-12-29T00:00:00Z')],
    to: [res('p2', 'c1', 'failed', '2026-12-30T00:00:00Z')],
    cases: CASES, changesOnly: true,
  }).rows.length, 0);
});

test('TMS-C02: analyzeStability marks flaky by status changes and retry rate', () => {
  const results = [
    res('r1', 'c1', 'passed', '2026-12-20T00:00:00Z'),
    res('r2', 'c1', 'failed', '2026-12-21T00:00:00Z'),
    res('r3', 'c1', 'passed', '2026-12-22T00:00:00Z'),
    res('r4', 'c1', 'failed', '2026-12-23T00:00:00Z'),
    res('r5', 'c2', 'passed', '2026-12-23T00:00:00Z', { attempts: 3, flaky: true }),
    res('r6', 'c3', 'passed', '2026-12-23T00:00:00Z'),
    res('r7', 'c4', 'failed', '2026-12-23T00:00:00Z', { attempts: 1 }),
  ];
  const out = analyzeStability(results);
  const byUid = Object.fromEntries(out.cases.map(c => [c.uid, c]));
  assert.equal(byUid.c1.flaky, true);
  assert.ok(byUid.c1.marks.includes('Flaky'));
  assert.ok(byUid.c1.statusChanges >= 2);
  assert.equal(byUid.c2.flaky, true);
  assert.ok(byUid.c2.reasons.some(x => x.includes('retry failure rate')));
  assert.equal(byUid.c3.flaky, false);
  assert.ok(byUid.c3.marks.includes('New'));
  // A single deterministic failure with no retries must NOT be marked flaky.
  assert.equal(byUid.c4.flaky, false);
  assert.equal(byUid.c4.retryFailureRate, 0);
  assert.ok(!byUid.c4.marks.includes('Retried'));
  assert.deepEqual(out.summary.flakyCaseUids, ['c1', 'c2']);
  assert.deepEqual(analyzeStability(results), out);
});

test('TMS-C03: analyzeCoverageGaps detects uncovered, unapproved, unexecuted and orphan cases', () => {
  const reqs = [
    { uid: 'REQ-1', title: '认证' },
    { uid: 'REQ-2', title: '支付' },
    { uid: 'REQ-3', title: '无用例需求' },
    { uid: 'REQ-4', title: '仅有草稿用例' },
  ];
  const out = analyzeCoverageGaps({ requirements: reqs, cases: CASES, results: [], defects: [] });
  const kinds = out.gaps.map(g => g.kind);
  assert.ok(kinds.includes('uncovered-requirement'));
  assert.ok(kinds.includes('unapproved-coverage'));
  assert.ok(kinds.includes('orphan-case'));
  assert.equal(out.summary.covered, 3);
  assert.equal(out.summary.approvedCovered, 2);
  assert.equal(out.summary.gapCount, out.gaps.length);
  assert.equal(out.gaps.find(g => g.target === 'REQ-3').severity, 'critical');
  assert.deepEqual(analyzeCoverageGaps({ requirements: reqs, cases: CASES, results: [], defects: [] }), out);
  // An approved case whose requirement already reported unexecuted coverage
  // must not be double-counted as untested-approved-case.
  const linked = analyzeCoverageGaps({
    requirements: [reqs[0]],
    cases: [CASES[0], CASES[3], CASES[4]],
    results: [], defects: [],
  });
  assert.equal(linked.gaps.filter(g => g.target === 'c1').length, 0);
  assert.equal(linked.gaps.filter(g => g.kind === 'unexecuted-requirement').length, 1);
  assert.deepEqual(linked.gaps.filter(g => g.kind === 'untested-approved-case').map(g => g.target), ['c4']);
});

test('TMS-C04: prioritizeCases is explainable and supports full manual override', () => {
  const results = [res('r1', 'c4', 'failed', '2026-12-30T00:00:00Z')];
  const defects = [{ id: 'd1', status: 'open', linkedUids: ['c4'] }];
  const base = prioritizeCases({ cases: CASES, results, defects });
  assert.equal(base.items.length, CASES.length);
  assert.equal(base.items[0].uid, 'c4');
  assert.equal(base.items[0].tier, 'Very High');
  assert.ok(base.items[0].reasons.some(r => r.factor === 'last-status:failed'));
  assert.ok(base.items.every((it, i) => it.rank === i + 1));
  const overridden = prioritizeCases({
    cases: CASES, results, defects,
    overrides: { c3: { rank: 1, tier: 'Very High', reason: '人工指定冒烟先行' } },
  });
  assert.equal(overridden.items[0].uid, 'c3');
  assert.equal(overridden.items[0].overridden, true);
  assert.equal(overridden.summary.overriddenCount, 1);
  assert.throws(() => prioritizeCases({ cases: CASES, overrides: { c1: { tier: 'Bogus' } } }), /invalid/);
});

test('TMS-C05: buildRerunPlan honors anchor results, modes and human-only actor', () => {
  const plan = { id: 'p1', name: '回归基线', environment: 'local', caseUids: ['c1', 'c2', 'c3', 'c4'] };
  const results = [
    res('p1', 'c1', 'passed', '2026-12-29T00:00:00Z'),
    res('p1', 'c2', 'failed', '2026-12-29T00:00:01Z'),
    res('p1', 'c3', 'skipped', '2026-12-29T00:00:02Z'),
  ];
  const failedTests = buildRerunPlan(plan, results, { ...HUMAN, cases: CASES, mode: 'failed-tests', rerunGroup: 'ci-42' });
  assert.deepEqual(failedTests.plan.caseUids, ['c2']);
  assert.equal(failedTests.plan.rerunGroup, 'ci-42');
  assert.equal(failedTests.rerun.anchorPlanId, 'p1');
  assert.equal(failedTests.rerun.rerunGroup, 'ci-42');
  assert.equal(failedTests.rerun.excludedCount, 3);
  const failedSuites = buildRerunPlan(plan, results, { ...HUMAN, cases: CASES, mode: 'failed-suites' });
  assert.deepEqual(failedSuites.plan.caseUids, ['c1', 'c2']);
  const all = buildRerunPlan(plan, results, { ...HUMAN, cases: CASES, mode: 'all' });
  assert.deepEqual(all.plan.caseUids, ['c1', 'c2', 'c3', 'c4']);
  const optedOut = buildRerunPlan(plan, results, { ...HUMAN, cases: CASES, rerunAll: true });
  assert.deepEqual(optedOut.plan.caseUids, all.plan.caseUids);
  assert.notEqual(failedTests.plan.id, failedSuites.plan.id);
  assert.throws(() => buildRerunPlan(plan, results, { ...HUMAN, actor: 'auto-runner', cases: CASES }), /human/);
  assert.throws(() => buildRerunPlan(plan, results, { ...HUMAN, actor: 'ai:bot', cases: CASES }), /human/);
  assert.throws(() => buildRerunPlan(plan, results, { ...HUMAN, actor: 'Claude', cases: CASES }), /human/);
  assert.throws(() => buildRerunPlan(plan, results, { ...HUMAN, autoCommit: true, cases: CASES }), /forbidden/);
  assert.throws(() => buildRerunPlan(plan, results, { ...HUMAN, autoCommit: 1, cases: CASES }), /forbidden/);
  assert.throws(() => buildRerunPlan(plan, results, { ...HUMAN, autoCommit: 'yes', cases: CASES }), /forbidden/);
});

test('TMS-C06: local MCP JSON-RPC is read-only and refuses mutating tools', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats-tms-mcp-'));
  const store = createTmsStore(dir);
  store.upsertCase({ ...HUMAN, uid: 'c1', title: '登录', priority: 'P0', severity: 'critical' });
  const plan = store.addPlan({ ...HUMAN, name: 'P1', caseUids: ['c1'] });
  store.addResult(plan.id, { ...HUMAN, uid: 'c1', status: 'failed' });
  const call = (method, params) => handleMcpJsonRpc({ jsonrpc: '2.0', id: 1, method, params }, { store });
  const init = call('initialize', {});
  assert.equal(init.result.serverInfo.name, 'ai-test-studio-local-tms');
  assert.equal(init.result.readOnly, true);
  assert.equal(call('tools/list', {}).result.tools.length, MCP_TOOLS.length);
  const gap = call('tools/call', { name: 'tms_gaps', arguments: {} });
  assert.equal(gap.result.isError, false);
  assert.ok(gap.result.content[0].text.length > 0);
  const compare = call('tools/call', { name: 'tms_compare', arguments: { from: plan.id, to: plan.id } });
  assert.equal(compare.result.structuredContent.summary.stillFailed, 1);
  for (const banned of ['tms_create_case', 'tms_record_result', 'autoCommit', 'release']) {
    const r = call('tools/call', { name: banned, arguments: {} });
    assert.equal(r.error.data.code, 'TMS_HUMAN_ONLY_REQUIRED');
    assert.equal(mcpHttpStatus(r), 403);
  }
  const audit = call('tools/call', { name: 'tms_audit', arguments: {} });
  assert.ok(Array.isArray(audit.result.structuredContent.entries));
  assert.equal(audit.result.structuredContent.check.ok, true);
  const badPlan = call('tools/call', { name: 'tms_compare', arguments: { from: 'nope', to: plan.id } });
  assert.equal(badPlan.error.code, -32004);
  assert.equal(mcpHttpStatus(badPlan), 404);
  assert.equal(call('unknown/method', {}).error.code, -32601);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('TMS-C07: tampered audit chain and automated actors are refused by the pure core', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats-tms-gate-'));
  const store = createTmsStore(dir);
  store.upsertCase({ ...HUMAN, uid: 'c1', title: '登录' });
  const state = store.load();
  assert.equal(replayAudit(state.audit).ok, true);
  state.audit[0] = { ...state.audit[0], actor: 'tampered' };
  assert.equal(replayAudit(state.audit).ok, false);
  for (const actor of ['Claude', 'codebuddy', 'system', 'ai-agent', 'agent-auto', 'bot:1']) {
    assert.throws(() => requireHuman({ ...HUMAN, actor }), /human/);
  }
  // local-qa is the self-test ingest identity, not a human review sign-off.
  assert.equal(requireHuman({ ...HUMAN, actor: 'local-qa' }), 'local-qa');
  fs.rmSync(dir, { recursive: true, force: true });
});
