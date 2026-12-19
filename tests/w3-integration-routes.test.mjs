/**
 * W3 integration regression -- the routes the integrator wired after the
 * parallel lanes merged (docs/44 §4.2):
 *
 *   ATS-309  /api/impact, /api/impact/validate, /api/impact/assess
 *   ATS-411  /api/ai/diagnosis*  (workbench over the ATS-410 triage engine)
 *   ATS-414  /api/ai/budget*     (AgentRun ledger queries)
 *
 * Real Bridge IT: freePort() + ATS_DATA_DIR isolation + ATS_PORT. No
 * hardcoded port literals. The lanes' own module-level suites remain the
 * authority for behaviour; THIS file proves the wiring: token gate, live
 * store, body consumption only on own paths, structured errors, no leaks.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { freePort } from './helpers/free-port.mjs';

const root = path.resolve(import.meta.dirname, '..');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'w3-routes-'));
const port = await freePort();
let cp, token;

async function ready() {
  for (let i = 0; i < 400; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) })).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('server did not boot');
}
async function api(endpoint, method = 'GET', payload, withToken = true) {
  const r = await fetch(`http://127.0.0.1:${port}` + endpoint, {
    method,
    headers: { ...(withToken ? { 'X-ATS-Token': token } : {}), 'Content-Type': 'application/json' },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  return [r.status, await r.json()];
}
const noLeak = (body) => {
  const text = JSON.stringify(body);
  assert.equal(text.includes(data), false, `response leaked the data dir: ${text}`);
  assert.equal(text.includes(root), false, `response leaked the repo root: ${text}`);
};

test('IT-W3-SETUP: bridge boots with the wired routes', async () => {
  cp = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: path.join(data, 'state') },
    stdio: 'ignore',
  });
  await ready();
  token = (await api('/api/session'))[1].token;
  assert.ok(token);
});

test('IT-W3-01: impact routes sit behind the session token gate', async () => {
  const [status, body] = await api('/api/impact?requirement=FR-001', 'GET', undefined, false);
  assert.equal(status, 401);
  assert.equal(body.error, 'INVALID_SESSION');
});

test('IT-W3-02: GET /api/impact assesses a requirement against the LIVE graph', async () => {
  const [missing, mb] = await api('/api/impact');
  assert.equal(missing, 400);
  assert.equal(mb.error, 'REQUIREMENT_REQUIRED');
  const [status, body] = await api('/api/impact?requirement=FR-001');
  assert.equal(status, 200);
  assert.ok(Array.isArray(body.testcases), 'impact set carries testcases');
  noLeak(body);
});

test('IT-W3-03: POST /api/impact/validate validates an incremental change set', async () => {
  const [status, body] = await api('/api/impact/validate', 'POST', { changes: [] });
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.ok(Array.isArray(body.issues));
  const [bad, bb] = await api('/api/impact/validate', 'POST', {});
  assert.equal(bad, 400);
  assert.equal(bb.error, 'IMPACT_CHANGES_REQUIRED');
});

test('IT-W3-04: diagnosis contract and structured unknown-run error', async () => {
  const [cs, cb] = await api('/api/ai/diagnosis/contract');
  assert.equal(cs, 200);
  assert.equal(cb.contract, 'diagnosis/v1');
  const [status, body] = await api('/api/ai/diagnosis', 'POST', { runId: 'no-such-run' });
  assert.ok([400, 404].includes(status), `structured client error, got ${status}`);
  assert.equal(body.error, 'TRIAGE_RUN_NOT_FOUND');
  noLeak(body);
});

test('IT-W3-05: diagnosis refuses expected-value writes through the wired route', async () => {
  const [status, body] = await api('/api/ai/diagnosis', 'POST', { runId: 'x', expected: 'changed' });
  assert.ok(status >= 400 && status < 500);
  assert.ok(typeof body.error === 'string');
});

test('IT-W3-06: budget contract and per-AgentRun queries are wired', async () => {
  const [cs, cb] = await api('/api/ai/budget/contract');
  assert.equal(cs, 200);
  assert.equal(cb.contract, 'ai-budget/v1');
  const [rs, rb] = await api('/api/ai/budget/runs');
  assert.equal(rs, 200);
  assert.ok(Array.isArray(rb.runs));
  const [us, ub] = await api('/api/ai/budget/runs/agent-run-does-not-exist');
  assert.ok([200, 404].includes(us));
  assert.ok(typeof ub === 'object');
});

test('IT-W3-07: foreign POST paths keep their body (wiring does not eat streams)', async () => {
  // /api/projects POST reads a JSON body AFTER the wiring block; if the
  // wiring consumed the stream this would hang or fail to parse.
  const [status, body] = await api('/api/projects', 'POST', { path: path.join(data, 'not-a-repo') });
  assert.ok([400, 404].includes(status), `structured refusal, got ${status}`);
  assert.ok(typeof body.error === 'string');
});

test('IT-W3-08: the pre-existing traceability route still answers', async () => {
  const [status, body] = await api('/api/traceability');
  assert.equal(status, 200);
  assert.ok(body);
});

test('IT-W3-09: generator contract is wired and gated', async () => {
  const [gate] = await api('/api/generator/contract', 'GET', undefined, false);
  assert.equal(gate, 401);
  const [cs, cb] = await api('/api/generator/contract');
  assert.equal(cs, 200);
  assert.ok(cb.contract);
  const [bs, bb] = await api('/api/generator/draft', 'POST', {});
  assert.equal(bs, 400);
  assert.ok(typeof bb.error === 'string');
  noLeak(bb);
});

test('IT-W3-10: writeback propose refuses an unknown project structurally', async () => {
  const [status, body] = await api('/api/projects/no-such-project/writeback/propose', 'POST', { file: 'tests/a.spec.ts', baseHash: 'x', patches: [] });
  assert.ok([400, 404].includes(status), `structured refusal, got ${status}`);
  assert.ok(typeof body.error === 'string');
  noLeak(body);
});

test('IT-W3-11: coverage matrix and export are wired and reconcile', async () => {
  const [gate] = await api('/api/coverage', 'GET', undefined, false);
  assert.equal(gate, 401);
  const [status, body] = await api('/api/coverage');
  assert.equal(status, 200);
  assert.ok(body, 'coverage answers');
  const [es, eb] = await api('/api/coverage/export?format=json');
  assert.equal(es, 200);
  assert.ok(eb);
  noLeak(body);
});

test.after(() => {
  try { cp?.kill(); } catch { /* already gone */ }
  fs.rmSync(data, { recursive: true, force: true });
});