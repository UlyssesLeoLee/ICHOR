/**
 * W4 integration regression -- the handlers the integrator wired after the
 * parallel lanes merged (docs/62 §3):
 *
 *   ATS-406  /api/worktree/*      (worktree candidates; no auto-commit path)
 *   ATS-412  /api/ai/evalset/*    (deterministic local fixed eval set)
 *
 * Real Bridge IT: freePort() + ATS_DATA_DIR isolation + ATS_PORT. No
 * hardcoded port literals. The lanes' own suites remain the authority for
 * behaviour; THIS file proves the wiring: token gate, body consumption only
 * on its own route, structured errors, no absolute-path or canary leaks.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { freePort } from './helpers/free-port.mjs';
import { CANARY_SECRET } from '../server/ai/evalset.mjs';

const root = path.resolve(import.meta.dirname, '..');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'w4-routes-'));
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
  assert.equal(text.includes(CANARY_SECRET), false, `response leaked the eval canary: ${text}`);
};

test('IT-W4-SETUP: bridge boots with the wired W4 routes', async () => {
  cp = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: path.join(data, 'state') },
    stdio: 'ignore',
  });
  await ready();
  token = (await api('/api/session'))[1].token;
  assert.ok(token);
});

test('IT-W4-01: both W4 route families sit behind the session token gate', async () => {
  for (const endpoint of ['/api/worktree/contract', '/api/ai/evalset/contract']) {
    const [status, body] = await api(endpoint, 'GET', undefined, false);
    assert.equal(status, 401);
    assert.equal(body.error, 'INVALID_SESSION');
  }
});

test('IT-W4-02: worktree contract is wired and carries the no-commit policy', async () => {
  const [status, body] = await api('/api/worktree/contract');
  assert.equal(status, 200);
  assert.equal(body.contract, 'worktree-candidate/v1');
  assert.ok(body.errorCodes.includes('WORKTREE_COMMIT_FORBIDDEN'));
  assert.match(body.commitPolicy, /no git add \(staging\), commit, push or tag path/);
  noLeak(body);
});

test('IT-W4-03: worktree POST refuses an empty body structurally', async () => {
  const [status, body] = await api('/api/worktree/candidates', 'POST', {});
  assert.equal(status, 400);
  assert.equal(body.error, 'WORKTREE_REQUEST_INVALID');
  noLeak(body);
});

test('IT-W4-04: eval-set contract and fixture metadata are wired without the canary', async () => {
  const [cs, cb] = await api('/api/ai/evalset/contract');
  assert.equal(cs, 200);
  assert.equal(cb.contract, 'ai-evalset/v1');
  assert.equal(cb.cases.length, 9);
  const [fs_, fb] = await api('/api/ai/evalset/fixtures');
  assert.equal(fs_, 200);
  assert.equal(fb.fixtures.length, 9);
  assert.equal(fb.fixtureSetDigest, cb.fixtureSetDigest);
  noLeak(cb);
  noLeak(fb);
});

test('IT-W4-05: eval-set report reconciles over the wired route', async () => {
  const [rs, rb] = await api('/api/ai/evalset/report');
  assert.equal(rs, 200);
  assert.equal(rb.report.contract, 'ai-evalset/report-v1');
  assert.equal(rb.report.allPass, true);
  const [ps, pb] = await api('/api/ai/evalset/reconcile', 'POST', { report: rb.report });
  assert.equal(ps, 200);
  assert.equal(pb.ok, true);
  assert.deepEqual(pb.failedChecks, []);
  noLeak(rb);
  noLeak(pb);
});

test('IT-W4-06: foreign POST bodies still reach their own handler', async () => {
  // /api/projects POST reads a JSON body AFTER the W4 wiring block; if the
  // worktree handler consumed the stream this would hang or fail to parse.
  const [status, body] = await api('/api/projects', 'POST', { path: path.join(data, 'not-a-repo') });
  assert.ok([400, 404].includes(status), `structured refusal, got ${status}`);
  assert.ok(typeof body.error === 'string');
  noLeak(body);
});

test.after(() => {
  try { cp?.kill(); } catch { /* already gone */ }
  fs.rmSync(data, { recursive: true, force: true });
});
