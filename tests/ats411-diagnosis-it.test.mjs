/**
 * ATS-411 integration tests: the MODULE-LEVEL full chain over real HTTP.
 *
 * WHAT IS UNDER TEST
 * ------------------
 * The wiring a Bridge integrator will do (docs/50-ATS411-DIAGNOSIS.md §6):
 * a real HTTP server on a free port mounts `createDiagnosisRouter`, the
 * workbench runs over the REAL ATS-410 triage engine, and the audit trail is
 * a real JSONL file on disk (the injected append/read sink).
 *
 *   triage result -> diagnosis (confidence) -> human verdict -> audit query
 *
 * plus: reclassify/revoke keep history; a RESTARTED workbench replays the
 * same log to the same state; the refusals are the documented codes; and the
 * whole chain is a READ of the run state and the test scripts -- the state
 * file and the fixture spec file are byte-identical afterwards.
 *
 * ST BOUNDARY (recorded honestly): the routes are NOT mounted in
 * server/index.mjs (lane B owns it), so this is a module-level IT, not a
 * real-Bridge end-to-end; the panel's browser ST is likewise not executed
 * here (see tests/ats411-panel.test.mjs and docs/evidence/ATS-411/README.md).
 *
 * Run: node --test tests/ats411-diagnosis-it.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { freePort } from './helpers/free-port.mjs';

import { createTriageEngine, caseKeyOf } from '../server/ai/triage.mjs';
import { createDiagnosisWorkbench, createDiagnosisRouter } from '../server/ai/diagnosis.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats-411-it-'));
const port = await freePort();
let server;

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
const CASE_KEY = caseKeyOf(CASE);
const FAILED_RUN = {
  id: 'run_1_550e8400e29b41d4a7164466',
  uid: 'run_1_550e8400e29b41d4a7164466',
  projectId: 'proj_demo',
  gitCommit: 'abc1234',
  status: 'failed',
  startedAt: '2026-11-18T00:00:00.000Z',
  finishedAt: '2026-11-18T00:01:00.000Z',
  summary: { passed: 0, failed: 1, skipped: 0, flaky: 0, total: 1, executions: 1, cases: [CASE] },
  runner: 'playwright',
};
const BASELINE_RUN = {
  ...FAILED_RUN,
  id: 'run_1_660e8400e29b41d4a7164466',
  uid: 'run_1_660e8400e29b41d4a7164466',
  gitCommit: 'base111',
  status: 'passed',
  summary: {
    passed: 1, failed: 0, skipped: 0, flaky: 0, total: 1, executions: 1,
    cases: [{ ...CASE, status: 'passed', error: '', attempts: [{ status: 'passed', retry: 0, duration: 5, error: '' }] }],
  },
};

const statePath = path.join(dir, 'state.json');
const auditPath = path.join(dir, 'diagnosis-audit.jsonl');
const specPath = path.join(dir, 'tests', 'login.spec.ts');
const SPEC_TEXT = 'test("login works", async () => { expect(5).toBe(3); });\n';
fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
fs.writeFileSync(specPath, SPEC_TEXT);
fs.writeFileSync(statePath, JSON.stringify({ schema: 1, projects: [], runs: [FAILED_RUN, BASELINE_RUN] }, null, 2));

/** The JSONL audit sink an integrator would wire (append-only). */
function jsonlSink(file) {
  return {
    appendAudit: (e) => { fs.appendFileSync(file, `${JSON.stringify(e)}\n`); },
    readAudit: () => (fs.existsSync(file)
      ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
      : []),
  };
}

function makeWorkbench(sinkFile = auditPath) {
  const runs = JSON.parse(fs.readFileSync(statePath, 'utf8')).runs;
  const triageEngine = createTriageEngine({
    readRun: (id) => runs.find((r) => r.id === id || r.uid === id) ?? null,
    // The suspect change is injected, exactly like the Bridge injects its
    // read-only git reader: the test script changed between the two commits.
    gitChanged: (from, to, file) => from === 'base111' && to === 'abc1234' && file === 'tests/login.spec.ts',
    gitDiff: () => [{ file: 'tests/login.spec.ts', added: 1, removed: 1 }],
  });
  return createDiagnosisWorkbench({ triageEngine, ...jsonlSink(sinkFile) });
}

const workbench = makeWorkbench();
const route = createDiagnosisRouter({ workbench });

async function call(method, endpoint, payload) {
  const r = await fetch(`http://127.0.0.1:${port}${endpoint}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  return [r.status, await r.json()];
}

test.before(async () => {
  server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    let body = null;
    if (req.method === 'POST') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { body = {}; }
    }
    const out = await route({
      method: req.method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      body,
    });
    if (!out) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{"error":"NOT_FOUND"}'); return; }
    res.writeHead(out.status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(out.payload));
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
});

test.after(() => {
  try { server?.close(); } catch { /* already gone */ }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
});

function verdictPayload(overrides = {}) {
  return {
    runId: FAILED_RUN.id,
    baselineRunId: BASELINE_RUN.id,
    caseKey: CASE_KEY,
    verdict: 'false-positive',
    operator: 'reviewer-a',
    reason: 'confirmed against the case diff: the expectation predates the behaviour change',
    ...overrides,
  };
}

/* ------------------------------------------------------------ the tests */

test('the contract endpoint states the closed states, the transitions and the write policy', async () => {
  const [status, body] = await call('GET', '/api/ai/diagnosis/contract');
  assert.equal(status, 200);
  assert.equal(body.contract, 'diagnosis/v1');
  assert.deepEqual([...body.states].sort(), ['false-positive', 'needs-dev-fix', 'pending', 'reproducible']);
  assert.equal(body.confidence.weightsSum, 1);
  assert.ok(body.writePolicy.includes('never changes an expected value'));
  const text = JSON.stringify(body);
  assert.ok(!/[A-Za-z]:\\\\/.test(text), 'no local path');
  assert.ok(!/apiKey|secret|password/i.test(text), 'no secret');
});

test('diagnose runs the real triage and adds a structured confidence per finding', async () => {
  const [status, body] = await call('POST', '/api/ai/diagnosis', { runId: FAILED_RUN.id, baselineRunId: BASELINE_RUN.id });
  assert.equal(status, 200);
  assert.equal(body.contract, 'diagnosis/v1');
  assert.equal(body.triage.contract, 'triage/v1');
  assert.equal(body.findings.length, 1);
  const f = body.findings[0];
  // The injected suspect change makes this a script finding.
  assert.equal(f.category, 'script');
  assert.equal(f.verdict, 'pending');
  const a = f.confidenceAssessment;
  assert.equal(a.factors.length, 5);
  const recomputed = Math.round(a.factors.reduce((s, x) => s + x.weight * x.value, 0) * 10000) / 10000;
  assert.equal(a.score, recomputed, 'the score must be recomputable from the factors');
  assert.ok(['high', 'medium', 'low'].includes(a.level));
  assert.ok(f.evidenceRefs.length >= 2);
});

test('the full chain: classify -> audit query -> state, over real HTTP with a real JSONL log', async () => {
  const [vs, vb] = await call('POST', '/api/ai/diagnosis/verdict', verdictPayload({
    evidenceRefs: (await call('POST', '/api/ai/diagnosis', { runId: FAILED_RUN.id, baselineRunId: BASELINE_RUN.id }))[1].findings[0].evidenceRefs,
  }));
  assert.equal(vs, 200);
  assert.equal(vb.action, 'classify');
  assert.equal(vb.entry.to, 'false-positive');
  // The audit is queryable and carries operator / time / reason / refs.
  const [as, ab] = await call('GET', `/api/ai/diagnosis/audit?runId=${FAILED_RUN.id}&caseKey=${encodeURIComponent(CASE_KEY)}`);
  assert.equal(as, 200);
  assert.equal(ab.total, 1);
  assert.equal(ab.entries[0].operator, 'reviewer-a');
  assert.ok(ab.entries[0].reason.length > 0);
  assert.ok(ab.entries[0].evidenceRefs.length >= 1);
  assert.match(ab.entries[0].at, /^\d{4}-\d{2}-\d{2}T/);
  // The state endpoint agrees, and the log file really holds the entry.
  const [ss, sb] = await call('GET', `/api/ai/diagnosis/state?runId=${FAILED_RUN.id}`);
  assert.equal(ss, 200);
  assert.equal(sb.verdicts[0].verdict, 'false-positive');
  const lines = fs.readFileSync(auditPath, 'utf8').split('\n').filter(Boolean);
  assert.equal(lines.length, 1);
  assert.equal(JSON.parse(lines[0]).to, 'false-positive');
});

test('reclassify and revoke keep the whole history in the log', async () => {
  const refs = (await call('POST', '/api/ai/diagnosis', { runId: FAILED_RUN.id, baselineRunId: BASELINE_RUN.id }))[1].findings[0].evidenceRefs;
  const [rs, rb] = await call('POST', '/api/ai/diagnosis/verdict', verdictPayload({ verdict: 'needs-dev-fix', reason: 'rechecked: the product behaviour is wrong', evidenceRefs: refs }));
  assert.equal(rs, 200);
  assert.equal(rb.action, 'reclassify');
  const [vs, vb] = await call('POST', '/api/ai/diagnosis/revoke', verdictPayload({ reason: 'the verdict was premature; rerun first', evidenceRefs: refs }));
  assert.equal(vs, 200);
  assert.equal(vb.action, 'revoke');
  assert.equal(vb.entry.to, 'pending');
  const [, ab] = await call('GET', `/api/ai/diagnosis/audit?runId=${FAILED_RUN.id}`);
  assert.equal(ab.total, 3, 'classify + reclassify + revoke, nothing deleted');
  assert.deepEqual(ab.entries.map((e) => e.action), ['classify', 'reclassify', 'revoke']);
});

test('the refusals are the documented codes and statuses', async () => {
  const refs = (await call('POST', '/api/ai/diagnosis', { runId: FAILED_RUN.id, baselineRunId: BASELINE_RUN.id }))[1].findings[0].evidenceRefs;
  const base = verdictPayload({ evidenceRefs: refs });
  let [s, b] = await call('POST', '/api/ai/diagnosis/verdict', { ...base, operator: '' });
  assert.equal(s, 400); assert.equal(b.error, 'DIAGNOSIS_OPERATOR_REQUIRED');
  [s, b] = await call('POST', '/api/ai/diagnosis/verdict', { ...base, reason: '' });
  assert.equal(s, 400); assert.equal(b.error, 'DIAGNOSIS_REASON_REQUIRED');
  [s, b] = await call('POST', '/api/ai/diagnosis/verdict', { ...base, evidenceRefs: [] });
  assert.equal(s, 400); assert.equal(b.error, 'DIAGNOSIS_EVIDENCE_REQUIRED');
  [s, b] = await call('POST', '/api/ai/diagnosis/verdict', { ...base, verdict: 'looks-fine' });
  assert.equal(s, 400); assert.equal(b.error, 'DIAGNOSIS_VERDICT_INVALID');
  [s, b] = await call('POST', '/api/ai/diagnosis/verdict', { ...base, expectedValue: 'expect(5).toBe(5)' });
  assert.equal(s, 400); assert.equal(b.error, 'DIAGNOSIS_EXPECTED_WRITE_FORBIDDEN');
  [s, b] = await call('POST', '/api/ai/diagnosis', { runId: 'run_1_000000000000000000000000' });
  assert.equal(s, 404); assert.equal(b.error, 'TRIAGE_RUN_NOT_FOUND');
  [s, b] = await call('POST', '/api/ai/diagnosis/verdict', { ...base, caseKey: 'tests/other.spec.ts::nope' });
  assert.equal(s, 404); assert.equal(b.error, 'DIAGNOSIS_CASE_NOT_FOUND');
  // The case is pending after the revoke above: revoking again is illegal.
  [s, b] = await call('POST', '/api/ai/diagnosis/revoke', base);
  assert.equal(s, 400); assert.equal(b.error, 'DIAGNOSIS_TRANSITION_INVALID');
});

test('a RESTARTED workbench replays the same JSONL log to the same state', async () => {
  // classify again so the restarted workbench has a non-pending state to see.
  const refs = (await call('POST', '/api/ai/diagnosis', { runId: FAILED_RUN.id, baselineRunId: BASELINE_RUN.id }))[1].findings[0].evidenceRefs;
  await call('POST', '/api/ai/diagnosis/verdict', verdictPayload({ verdict: 'reproducible', reason: 'rerun reproduced the failure twice', evidenceRefs: refs }));
  const restarted = makeWorkbench(); // a NEW workbench over the SAME file
  const state = restarted.stateOf(FAILED_RUN.id);
  assert.equal(state.verdicts[0].verdict, 'reproducible');
  const audit = restarted.audit({ runId: FAILED_RUN.id });
  assert.equal(audit.total, 4);
  // And its router serves the same state over the route function.
  const restartedRoute = createDiagnosisRouter({ workbench: restarted });
  const out = await restartedRoute({ method: 'GET', path: '/api/ai/diagnosis/state', query: { runId: FAILED_RUN.id } });
  assert.equal(out.status, 200);
  assert.equal(out.payload.verdicts[0].verdict, 'reproducible');
});

test('the whole chain is a READ: the state file and the test script are byte-identical', async () => {
  const stateBefore = fs.readFileSync(statePath);
  const specBefore = fs.readFileSync(specPath);
  const refs = (await call('POST', '/api/ai/diagnosis', { runId: FAILED_RUN.id, baselineRunId: BASELINE_RUN.id }))[1].findings[0].evidenceRefs;
  await call('POST', '/api/ai/diagnosis/verdict', verdictPayload({ verdict: 'needs-dev-fix', reason: 'final check for the read-only proof', evidenceRefs: refs }));
  await call('POST', '/api/ai/diagnosis/revoke', verdictPayload({ reason: 'read-only proof cleanup', evidenceRefs: refs }));
  assert.deepEqual(fs.readFileSync(statePath), stateBefore, 'the run state must not change');
  assert.deepEqual(fs.readFileSync(specPath), specBefore, 'the test script (its expectations) must not change');
});

test('the router declines foreign paths and refuses unknown diagnosis routes', async () => {
  assert.equal(await route({ method: 'GET', path: '/api/health' }), null);
  const [s, b] = await call('GET', '/api/ai/diagnosis/nope');
  assert.equal(s, 404);
  assert.equal(b.error, 'DIAGNOSIS_REQUEST_INVALID');
});

test('an unreadable audit log surfaces as 503, not as an empty history', async () => {
  const broken = createDiagnosisWorkbench({
    triageEngine: createTriageEngine({ readRun: () => FAILED_RUN }),
    appendAudit: () => {},
    readAudit: () => { throw new Error('corrupt log'); },
  });
  const brokenRoute = createDiagnosisRouter({ workbench: broken });
  const out = await brokenRoute({ method: 'GET', path: '/api/ai/diagnosis/audit', query: { runId: FAILED_RUN.id } });
  assert.equal(out.status, 503);
  assert.equal(out.payload.error, 'DIAGNOSIS_AUDIT_UNAVAILABLE');
});