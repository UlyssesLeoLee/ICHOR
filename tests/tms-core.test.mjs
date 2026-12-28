/**
 * ATS-TMS / ai-test-tms/v1 -- pure core unit tests.
 *
 * The core has NO node:fs / child_process / network dependencies. Every
 * invariant is deterministic: vanadium-free digests, replayable audit chain,
 * human-only mutations, JUnit/CSV round-trips, and auditable analytics.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../server/tms/model.mjs';
import { TMS_CONTRACT_VERSION, FORBIDDEN_AUTO_ACTIONS } from '../server/tms/contract.mjs';

const HUMAN = { actor: 'alice-qa', timestamp: '2026-12-28T00:00:00.000Z' };
const SAMPLE_JUNIT = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites><testsuite name="playwright" tests="4" failures="1" skipped="1">
  <testcase name="首页响应正常" classname="tests/home.spec.ts" time="0.12"><system-out>ok</system-out></testcase>
  <testcase name="断言失败" classname="tests/home.spec.ts" time="0.31"><failure message="expected 200 got 500">stack &amp; detail</failure></testcase>
  <testcase name="跳过用例" classname="tests/home.spec.ts"><skipped message="wip"/></testcase>
  <testcase name="重试后通过" classname="tests/home.spec.ts" time="0.9"><flakyFailure message="first attempt failed"/></testcase>
</testsuite></testsuites>`;

test('UT-TMS-01: contract vocabulary is frozen and complete', () => {
  assert.equal(TMS_CONTRACT_VERSION, 'ai-test-tms/v1');
  assert.deepEqual([...FORBIDDEN_AUTO_ACTIONS], ['autoCommit', 'autoMerge', 'autoApprove', 'autoRelease', 'release', 'bypass', 'forcePass']);
  assert.ok(m.RESULT_STATUS.includes('blocked') && m.RESULT_STATUS.includes('retest'));
  assert.ok(m.VERDICT.includes('false-positive') && m.VERDICT.includes('needs-dev-fix'));
});

test('UT-TMS-02: case metadata versions, custom fields and review gate', () => {
  const c1 = m.createCaseMetadata({ ...HUMAN, uid: 'tc_1', title: 'Login', suite: 'Auth', tags: ['smoke', 'smoke'], customFields: { jira: 'AUTH-1' }, refs: ['REQ-1'] });
  assert.equal(c1.version, 1);
  assert.deepEqual(c1.tags, ['smoke']);
  assert.equal(m.verifyCaseDigest(c1), true);
  const c2 = m.createCaseMetadata({ ...HUMAN, uid: 'tc_1', title: 'Login v2', customFields: { owner: 'bob' }, reviewStatus: 'approved', reviewer: 'bob', approvedBy: 'alice-qa' }, c1);
  assert.equal(c2.version, 2);
  assert.deepEqual(c2.customFields, { jira: 'AUTH-1', owner: 'bob' });
  assert.equal(m.verifyCaseDigest(c2), true);
  assert.equal(m.verifyCaseDigest({ ...c2, title: 'tampered' }), false);
  assert.throws(() => m.createCaseMetadata({ ...HUMAN, uid: 'tc_1', reviewStatus: 'approved', reviewer: 'alice-qa', approvedBy: 'alice-qa' }, c1),
    (e) => e.code === 'TMS_REVIEW_REQUIRES_HUMAN');
});

test('UT-TMS-03: every forbidden auto-action and AI identity is refused', () => {
  for (const key of FORBIDDEN_AUTO_ACTIONS) {
    assert.throws(() => m.createCaseMetadata({ ...HUMAN, uid: 'tc_1', [key]: true }), (e) => e.code === 'TMS_HUMAN_ONLY_REQUIRED', key);
  }
  assert.throws(() => m.createPlan({ ...HUMAN, name: 'P', actor: 'agent-auto' }), (e) => e.code === 'TMS_HUMAN_ONLY_REQUIRED');
  assert.throws(() => m.appendAudit([], { ...HUMAN, actor: 'bot-1', action: 'x', target: 'y' }), (e) => e.code === 'TMS_HUMAN_ONLY_REQUIRED');
});

test('UT-TMS-04: plans, results and closure discipline', () => {
  const p = m.createPlan({ ...HUMAN, name: 'R1', environment: 'chromium', caseUids: ['tc_1'] });
  const r = m.recordResult(p, { ...HUMAN, uid: 'tc_1', status: 'passed', steps: [{ action: 'goto', status: 'passed' }] });
  assert.equal(r.planId, p.id);
  assert.equal(r.status, 'passed');
  assert.throws(() => m.recordResult(p, { ...HUMAN, uid: 'tc_2', status: 'passed' }), (e) => e.code === 'TMS_CASE_NOT_IN_PLAN');
  assert.throws(() => m.recordResult(p, { ...HUMAN, uid: 'tc_1', status: 'passed', verdict: 'maybe' }), (e) => e.code === 'TMS_INVALID_INPUT');
  const closed = m.closePlan(p, HUMAN);
  assert.equal(closed.id, p.id, 'closing preserves the plan identity');
  assert.equal(closed.status, 'closed');
  assert.throws(() => m.recordResult(closed, { ...HUMAN, uid: 'tc_1', status: 'passed' }), (e) => e.code === 'TMS_PLAN_CLOSED');
});

test('UT-TMS-05: defects carry local verdict and external ref only', () => {
  const d = m.createDefect({ ...HUMAN, title: 'Bug', severity: 'critical', verdict: 'needs-dev-fix', linkedUids: ['tc_1'], externalRef: 'JIRA-42' });
  assert.equal(d.status, 'open');
  assert.deepEqual(d.linkedUids, ['tc_1']);
  const u = m.updateDefect(d, { ...HUMAN, status: 'triaged' });
  assert.equal(u.id, d.id);
  assert.equal(u.status, 'triaged');
  assert.equal(u.externalRef, 'JIRA-42');
});

test('UT-TMS-06: audit chain is replayable and detects tampering', () => {
  let chain = [];
  for (let i = 1; i <= 3; i++) chain.push(m.appendAudit(chain, { ...HUMAN, action: `step.${i}`, target: `tc_${i}` }));
  assert.equal(m.replayAudit(chain).ok, true);
  assert.equal(m.replayAudit(chain).count, 3);
  assert.deepEqual(m.replayAudit([{ ...chain[0], target: 'other' }, ...chain.slice(1)]), { ok: false, brokenAt: 0, reason: 'AUDIT_DIGEST_MISMATCH' });
  assert.deepEqual(m.replayAudit([chain[1], chain[0], chain[2]]), { ok: false, brokenAt: 0, reason: 'SEQ_MISMATCH' });
});

test('UT-TMS-07: JUnit XML ingestion maps pass/fail/skip/flaky and checks declared counts', () => {
  const j = m.parseJUnitXml(SAMPLE_JUNIT);
  assert.equal(j.checks.parsedCasesMatchDeclared, true);
  assert.deepEqual(j.totals, { suites: 1, cases: 4, passed: 2, failed: 1, skipped: 1, flaky: 1 });
  const failed = j.cases.find(c => c.status === 'failed');
  assert.match(failed.error, /expected 200 got 500 stack & detail/);
  const flaky = j.cases.find(c => c.flaky);
  assert.equal(flaky.status, 'passed');
  assert.equal(flaky.attempts, 2);
  const round = m.parseJUnitXml(m.buildJUnitXml(j.cases));
  assert.equal(round.cases.length, j.cases.length);
  assert.equal(round.totals.failed, 1);
  assert.throws(() => m.parseJUnitXml('<testsuites><testsuite name="broken" tests="1">'), (e) => e.code === 'TMS_INVALID_XML');
});

test('UT-TMS-08: CSV case inventory handles RFC4180 quoting and TestRail columns', () => {
  const c = m.createCaseMetadata({ ...HUMAN, uid: 'tc_csv', title: 'Quoted, title "A"', suite: 'Login', preconditions: 'logged out', steps: [{ action: 'fill "a,b"', expected: 'ok' }], tags: ['smoke'] });
  const csv = m.buildCasesCsv([c]);
  const parsed = m.parseCasesCsv(csv, HUMAN);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.cases[0].title, 'Quoted, title "A"');
  assert.equal(parsed.cases[0].suite, 'Login');
  assert.deepEqual(parsed.cases[0].steps, c.steps);
  assert.throws(() => m.parseCasesCsv('not,a,csv'), (e) => e.code === 'TMS_INVALID_CSV');
});

test('UT-TMS-09: traceability matrix, release readiness and trend are recomputable', () => {
  const c1 = m.createCaseMetadata({ ...HUMAN, uid: 'tc_1', title: 'A', refs: ['REQ-1'] });
  const c2 = m.createCaseMetadata({ ...HUMAN, uid: 'tc_2', title: 'B', refs: ['REQ-2'] });
  const p = m.createPlan({ ...HUMAN, name: 'P', caseUids: ['tc_1', 'tc_2'] });
  const r1 = m.recordResult(p, { ...HUMAN, uid: 'tc_1', status: 'passed' });
  const d = m.createDefect({ ...HUMAN, title: 'D', linkedUids: ['tc_2'] });
  const reqs = [{ uid: 'REQ-1', title: 'R1' }, { uid: 'REQ-2', title: 'R2' }, { uid: 'REQ-3', title: 'R3' }];
  const matrix = m.buildTraceabilityMatrix({ requirements: reqs, cases: [c1, c2], results: [r1], defects: [d] });
  assert.equal(matrix.summary.covered, 2);
  assert.equal(matrix.summary.gaps, 1);
  assert.deepEqual(matrix.rows.find(r => r.requirement === 'REQ-2').defectIds, [d.id]);
  const readiness = m.computeReleaseReadiness({ requirements: reqs, cases: [c1, c2], results: [r1], defects: [d] });
  assert.equal(readiness.checks.scoreMatchesComponents, true);
  // 2/3 coverage (.4) + 1/2 execution (.35) + 1 default-major open defect (.25*.85)
  assert.equal(readiness.score, 0.6542);
  assert.equal(readiness.band, 'at-risk');
  const trend = m.computeTrend([r1], { bucket: 'run' });
  assert.equal(trend.points[0].passed, 1);
  const md = m.renderMarkdownReport({ store: { requirements: reqs, cases: [c1, c2], plans: [p], results: [r1], defects: [d] }, generatedAt: HUMAN.timestamp });
  assert.match(md, /发布就绪度/);
  assert.match(md, /REQ-3/);
});
