/**
 * ATS-411 unit tests: the VERDICT state machine and the AUDIT trail.
 *
 * WHAT IS UNDER TEST
 * ------------------
 * The acceptance criterion 「可标误报/复现/需开发修复；不自动改期望值」:
 *
 *   * the state machine is CLOSED: pending -> one of the three verdicts,
 *     verdict -> a DIFFERENT verdict (reclassify), verdict -> pending
 *     (revoke); everything else is refused with DIAGNOSIS_TRANSITION_INVALID;
 *   * every transition carries operator / time / reason / evidence refs, and
 *     a transition without an audit append does NOT take effect;
 *   * revoke and reclassify keep the old entries (the history is append-only);
 *   * the state is a REPLAY of the log: a second workbench over the same log
 *     sees the same state;
 *   * any request carrying an expected-value field is refused
 *     (DIAGNOSIS_EXPECTED_WRITE_FORBIDDEN) -- the workbench has no path that
 *     changes an expected value.
 *
 * Run: node --test tests/ats411-verdict.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createTriageEngine, caseKeyOf, triageScope } from '../server/ai/triage.mjs';
import {
  DIAGNOSIS_STATES,
  DIAGNOSIS_VERDICTS,
  EXPECTED_WRITE_FIELDS,
  createDiagnosisWorkbench,
} from '../server/ai/diagnosis.mjs';

/* ------------------------------------------------------------- fixtures */

const CASE = {
  title: 'login works',
  file: 'tests/login.spec.ts',
  line: 12,
  status: 'failed',
  duration: 5,
  error: 'AssertionError: expected 5 to be 3',
  attemptsCount: 1,
  attempts: [{ status: 'failed', retry: 0, duration: 5, error: 'AssertionError: expected 5 to be 3' }],
};
const RUN = {
  id: 'run_1_550e8400e29b41d4a7164466',
  uid: 'run_1_550e8400e29b41d4a7164466',
  status: 'failed',
  gitCommit: 'abc1234',
  runner: 'playwright',
  startedAt: '2026-11-18T00:00:00.000Z',
  finishedAt: '2026-11-18T00:01:00.000Z',
  summary: { passed: 0, failed: 1, skipped: 0, flaky: 0, total: 1, executions: 1, cases: [CASE] },
};
const CASE_KEY = caseKeyOf(CASE);

function fixture({ appendAudit, readAudit, log = [] } = {}) {
  const triageEngine = createTriageEngine({ readRun: (id) => (id === RUN.id ? RUN : null) });
  const entries = log;
  let clock = Date.parse('2026-12-19T00:00:00.000Z');
  let seq = 0;
  const workbench = createDiagnosisWorkbench({
    triageEngine,
    appendAudit: appendAudit ?? ((e) => { entries.push(e); }),
    readAudit: readAudit ?? (() => entries),
    now: () => new Date(clock += 1000),
    newId: () => `diag_test_${++seq}`,
  });
  return { workbench, entries, triageEngine };
}

async function refsOf(triageEngine) {
  const report = await triageEngine.triage({ runId: RUN.id });
  return report.findings[0].evidenceRefs;
}

function verdictRequest(refs, overrides = {}) {
  return {
    runId: RUN.id,
    caseKey: CASE_KEY,
    verdict: 'false-positive',
    operator: 'reviewer-a',
    reason: 'the expectation was written against the old behaviour; confirmed by the case diff',
    evidenceRefs: refs,
    ...overrides,
  };
}

/* ------------------------------------------------------------ the tests */

test('the state set is closed: pending + the three verdicts', () => {
  assert.deepEqual([...DIAGNOSIS_VERDICTS].sort(), ['false-positive', 'needs-dev-fix', 'reproducible']);
  assert.deepEqual([...DIAGNOSIS_STATES].sort(), ['false-positive', 'needs-dev-fix', 'pending', 'reproducible']);
});

test('a workbench without an audit sink is refused at construction', () => {
  const triageEngine = createTriageEngine({ readRun: () => RUN });
  assert.throws(() => createDiagnosisWorkbench({ triageEngine }),
    (e) => e.code === 'DIAGNOSIS_AUDIT_UNAVAILABLE');
  assert.throws(() => createDiagnosisWorkbench({ triageEngine, appendAudit: () => {} }),
    (e) => e.code === 'DIAGNOSIS_AUDIT_UNAVAILABLE');
  assert.throws(() => createDiagnosisWorkbench({ appendAudit: () => {}, readAudit: () => [] }),
    (e) => e.code === 'DIAGNOSIS_REQUEST_INVALID');
});

test('diagnose is a READ: it appends no audit entry and leaves every finding pending', async () => {
  const { workbench, entries } = fixture();
  const report = await workbench.diagnose({ runId: RUN.id });
  assert.equal(report.contract, 'diagnosis/v1');
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].verdict, 'pending');
  assert.ok(report.findings[0].confidenceAssessment.factors.length === 5);
  assert.equal(entries.length, 0, 'diagnose must not write the audit log');
});

test('classify: pending -> verdict, with operator / time / reason / evidence in the audit entry', async () => {
  const { workbench, entries, triageEngine } = fixture();
  const refs = await refsOf(triageEngine);
  const r = await workbench.setVerdict(verdictRequest(refs));
  assert.equal(r.action, 'classify');
  assert.equal(r.entry.from, 'pending');
  assert.equal(r.entry.to, 'false-positive');
  assert.equal(r.entry.operator, 'reviewer-a');
  assert.ok(r.entry.reason.length > 0);
  assert.ok(r.entry.evidenceRefs.length >= 1);
  assert.match(r.entry.at, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(entries.length, 1);
  assert.equal(workbench.stateOf(RUN.id).verdicts[0].verdict, 'false-positive');
});

test('a verdict without operator / reason / evidence is refused, and nothing is appended', async () => {
  const { workbench, entries, triageEngine } = fixture();
  const refs = await refsOf(triageEngine);
  await assert.rejects(workbench.setVerdict(verdictRequest(refs, { operator: '  ' })),
    (e) => e.code === 'DIAGNOSIS_OPERATOR_REQUIRED');
  await assert.rejects(workbench.setVerdict(verdictRequest(refs, { reason: '' })),
    (e) => e.code === 'DIAGNOSIS_REASON_REQUIRED');
  await assert.rejects(workbench.setVerdict(verdictRequest(refs, { evidenceRefs: [] })),
    (e) => e.code === 'DIAGNOSIS_EVIDENCE_REQUIRED');
  assert.equal(entries.length, 0);
});

test('an unknown verdict value is refused (closed set)', async () => {
  const { workbench, triageEngine } = fixture();
  const refs = await refsOf(triageEngine);
  await assert.rejects(workbench.setVerdict(verdictRequest(refs, { verdict: 'looks-fine' })),
    (e) => e.code === 'DIAGNOSIS_VERDICT_INVALID');
});

test('a case that is not a failed case of the run is refused', async () => {
  const { workbench, triageEngine } = fixture();
  const refs = await refsOf(triageEngine);
  await assert.rejects(workbench.setVerdict(verdictRequest(refs, { caseKey: 'tests/other.spec.ts::nope' })),
    (e) => e.code === 'DIAGNOSIS_CASE_NOT_FOUND');
});

test('evidence refs out of the diagnosis scope are refused', async () => {
  const { workbench, triageEngine } = fixture();
  const refs = await refsOf(triageEngine);
  const bogusRun = refs.map((r) => (r.kind === 'run' ? { ...r, ref: 'run_1_elsewhere' } : r));
  await assert.rejects(workbench.setVerdict(verdictRequest(bogusRun)),
    (e) => e.code === 'DIAGNOSIS_EVIDENCE_OUT_OF_SCOPE');
  const bogusCase = refs.map((r) => (r.kind === 'case' ? { ...r, ref: 'tests/other.spec.ts::other' } : r));
  await assert.rejects(workbench.setVerdict(verdictRequest(bogusCase)),
    (e) => e.code === 'DIAGNOSIS_EVIDENCE_OUT_OF_SCOPE');
});

test('an evidence ref with an absolute path is refused (triage shape rules are reused)', async () => {
  const { workbench, triageEngine } = fixture();
  const refs = await refsOf(triageEngine);
  const abs = [{ kind: 'artifact', ref: 'C:\\Users\\someone\\trace.zip', digest: 'a'.repeat(64), detail: '' }];
  await assert.rejects(workbench.setVerdict(verdictRequest(abs)),
    (e) => e.code === 'TRIAGE_REQUEST_INVALID');
});

test('the SAME verdict again is refused; a DIFFERENT verdict is a reclassify that keeps history', async () => {
  const { workbench, entries, triageEngine } = fixture();
  const refs = await refsOf(triageEngine);
  await workbench.setVerdict(verdictRequest(refs));
  await assert.rejects(workbench.setVerdict(verdictRequest(refs)),
    (e) => e.code === 'DIAGNOSIS_TRANSITION_INVALID');
  const r = await workbench.setVerdict(verdictRequest(refs, { verdict: 'needs-dev-fix', reason: 'rechecked: the product behaviour is wrong' }));
  assert.equal(r.action, 'reclassify');
  assert.equal(r.entry.from, 'false-positive');
  assert.equal(r.entry.to, 'needs-dev-fix');
  assert.equal(entries.length, 2, 'the old entry must stay in the log');
  assert.equal(entries[0].to, 'false-positive');
});

test('revoke: verdict -> pending, history kept; revoking a pending case is refused', async () => {
  const { workbench, entries, triageEngine } = fixture();
  const refs = await refsOf(triageEngine);
  await assert.rejects(workbench.revoke(verdictRequest(refs)),
    (e) => e.code === 'DIAGNOSIS_TRANSITION_INVALID');
  await workbench.setVerdict(verdictRequest(refs));
  const r = await workbench.revoke(verdictRequest(refs, { reason: 'the earlier verdict was premature' }));
  assert.equal(r.action, 'revoke');
  assert.equal(r.entry.from, 'false-positive');
  assert.equal(r.entry.to, 'pending');
  assert.equal(entries.length, 2);
  assert.equal(workbench.stateOf(RUN.id).verdicts[0].verdict, 'pending');
  // After revoke the case can be classified again.
  const again = await workbench.setVerdict(verdictRequest(refs, { verdict: 'reproducible' }));
  assert.equal(again.action, 'classify');
});

test('a failed audit append leaves the state unchanged (no verdict without an audit trail)', async () => {
  const { workbench, triageEngine } = fixture({
    appendAudit: () => { throw new Error('disk full'); },
  });
  const refs = await refsOf(triageEngine);
  await assert.rejects(workbench.setVerdict(verdictRequest(refs)),
    (e) => e.code === 'DIAGNOSIS_AUDIT_UNAVAILABLE');
  assert.deepEqual(workbench.stateOf(RUN.id).verdicts, [], 'the state must still be pending for every case');
});

test('an unreadable audit log is an error, not an empty history', async () => {
  const { workbench, triageEngine } = fixture({
    readAudit: () => { throw new Error('corrupt'); },
  });
  const refs = await refsOf(triageEngine);
  await assert.rejects(workbench.setVerdict(verdictRequest(refs)),
    (e) => e.code === 'DIAGNOSIS_AUDIT_UNAVAILABLE');
  assert.throws(() => workbench.audit({ runId: RUN.id }), (e) => e.code === 'DIAGNOSIS_AUDIT_UNAVAILABLE');
});

test('the state is a REPLAY of the log: a second workbench over the same log sees the same state', async () => {
  const { workbench, entries, triageEngine } = fixture();
  const refs = await refsOf(triageEngine);
  await workbench.setVerdict(verdictRequest(refs));
  await workbench.setVerdict(verdictRequest(refs, { verdict: 'reproducible', reason: 'reclassify after rerun' }));
  const second = fixture({ log: entries });
  assert.equal(second.workbench.stateOf(RUN.id).verdicts[0].verdict, 'reproducible');
  assert.equal(second.workbench.audit({ runId: RUN.id }).total, 2);
});

test('the audit query filters by run and case, and hands out copies', async () => {
  const { workbench, entries, triageEngine } = fixture();
  const refs = await refsOf(triageEngine);
  await workbench.setVerdict(verdictRequest(refs));
  const q = workbench.audit({ runId: RUN.id, caseKey: CASE_KEY });
  assert.equal(q.total, 1);
  assert.equal(q.entries[0].seq, 1);
  q.entries[0].operator = 'tampered';
  assert.equal(entries[0].operator, 'reviewer-a', 'the returned entry must be a copy');
  assert.equal(workbench.audit({ runId: 'run_1_other' }).total, 0);
});

test('every expected-write field is refused on verdict, revoke and diagnose', async () => {
  const { workbench, entries, triageEngine } = fixture();
  const refs = await refsOf(triageEngine);
  for (const field of EXPECTED_WRITE_FIELDS) {
    await assert.rejects(workbench.setVerdict(verdictRequest(refs, { [field]: 'expect(x).toBe(4)' })),
      (e) => e.code === 'DIAGNOSIS_EXPECTED_WRITE_FORBIDDEN', `field ${field} must be refused on setVerdict`);
    await assert.rejects(workbench.revoke(verdictRequest(refs, { [field]: 'x' })),
      (e) => e.code === 'DIAGNOSIS_EXPECTED_WRITE_FORBIDDEN', `field ${field} must be refused on revoke`);
    await assert.rejects(workbench.diagnose({ runId: RUN.id, [field]: 'x' }),
      (e) => e.code === 'DIAGNOSIS_EXPECTED_WRITE_FORBIDDEN', `field ${field} must be refused on diagnose`);
  }
  assert.equal(entries.length, 0);
});

test('triageScope derives the run ids and case keys of a report (the ATS-410 extension)', async () => {
  const { triageEngine } = fixture();
  const report = await triageEngine.triage({ runId: RUN.id });
  const scope = triageScope(report);
  assert.deepEqual(scope.runIds, [RUN.id]);
  assert.ok(scope.caseKeys.has(CASE_KEY));
  assert.equal(scope.caseKeys.size, report.findings.length);
});