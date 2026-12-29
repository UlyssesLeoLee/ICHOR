/**
 * ATS-113 -- real-Bridge integration tests of the execution-confirmation
 * gate (docs/54 §4). TWO real Bridges: one in the default (legacy) mode,
 * one with ATS_TRUST_CONFIRM=strict.
 *
 * IT-113-01..08: the trust surface (risks + confirmation), the structured
 * 403 refusal, atomic acknowledgement validation, the persisted
 * confirmation, revocation clearing it (refused in EVERY mode), restart
 * persistence, and the frozen legacy contract for never-vouched projects.
 *
 * Isolation: freePort() + ATS_DATA_DIR under .ats110-scratch/ + ATS_PORT;
 * 20s boot window; every run is waited to a terminal status before the next
 * (PROJECT_ALREADY_RUNNING). No port literal.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { freePort } from './helpers/free-port.mjs';

const root = path.resolve(import.meta.dirname, '..');
// Generated state trees can exceed the host's bulk-delete threshold; use a
// uniquely named OS temp dir and let OS housekeeping reclaim it.
const scratch = path.join(os.tmpdir(), 'ats113-bridge-it-scratch');
fs.mkdirSync(scratch, { recursive: true });
const data = fs.mkdtempSync(path.join(scratch, 'it113-'));

const SPEC = "test('home passes', async ({page}) => {});\n";
// The fixtures are their OWN git repositories: a fixture nested in the
// platform worktree would make gitInfo() scan the whole platform tree
// (slow, load-dependent). Test-fixture setup only -- no product code path
// runs git commit/push (ATS-210 hard constraint).
function makeFixture(name, specFile) {
  const dir = path.join(data, name);
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), '{}');
  fs.writeFileSync(path.join(dir, 'playwright.config.ts'), 'export default {}');
  fs.writeFileSync(path.join(dir, 'tests', specFile), SPEC);
  spawnSync('git', ['init', '-q'], { cwd: dir, windowsHide: true });
  return dir;
}
const fixture = makeFixture('fixture-repo', 'home.spec.ts');
const fixture2 = makeFixture('fixture-repo-2', 'a.spec.ts');

const portL = await freePort();
const portS = await freePort();
const dirL = path.join(data, 'legacy');
const dirS = path.join(data, 'strict');
const children = [];
let cpL, cpS, tokenL, tokenS, projL, projS, projFresh;

function spawnBridge({ port, dataDir, env = {} }) {
  const cp = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: dataDir, ...env },
    stdio: 'ignore', windowsHide: true,
  });
  children.push(cp);
  return cp;
}
async function ready(port) {
  // >= the 20s alignment of the other real-Bridge suites; widened to 40s
  // because a loaded machine can delay every process spawn.
  for (let i = 0; i < 800; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) })).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`server on port ${port} did not boot within 40s`);
}
async function api(port, token, endpoint, method = 'GET', payload) {
  const r = await fetch(`http://127.0.0.1:${port}${endpoint}`, {
    method,
    headers: { 'X-ATS-Token': token, 'Content-Type': 'application/json' },
    body: payload ? JSON.stringify(payload) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  return [r.status, await r.json()];
}
const exited = (cp) => new Promise((resolve) => {
  if (cp.exitCode !== null || cp.signalCode !== null) return resolve();
  cp.once('exit', resolve);
});
async function waitRunTerminal(port, token, runId) {
  // Generous window: on a loaded machine the engine preflight spawns can
  // take tens of seconds; the assertion is the TERMINAL status, not speed.
  for (let i = 0; i < 300; i++) {
    const [, g] = await api(port, token, `/api/runs/${runId}`);
    if (g?.run && !['running', 'queued', 'cancelling'].includes(g.run.status)) return g.run.status;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`run ${runId} never reached a terminal status`);
}
const noLeak = (body) => {
  const text = JSON.stringify(body);
  assert.equal(text.includes(data), false, `response leaked the data dir: ${text}`);
  assert.equal(text.includes(root), false, `response leaked the repo root: ${text}`);
};

test('IT-113-SETUP: both Bridges boot; the fixture is registered on each', async () => {
  cpL = spawnBridge({ port: portL, dataDir: dirL });
  cpS = spawnBridge({ port: portS, dataDir: dirS, env: { ATS_TRUST_CONFIRM: 'strict' } });
  await ready(portL);
  await ready(portS);
  tokenL = (await api(portL, '', '/api/session'))[1].token;
  tokenS = (await api(portS, '', '/api/session'))[1].token;
  const [sl, bl] = await api(portL, tokenL, '/api/projects', 'POST', { path: fixture });
  assert.equal(sl, 201);
  projL = bl.project.id;
  const [ss, bs] = await api(portS, tokenS, '/api/projects', 'POST', { path: fixture });
  assert.equal(ss, 201);
  projS = bs.project.id;
  const [sf, bf] = await api(portL, tokenL, '/api/projects', 'POST', { path: fixture2 });
  assert.equal(sf, 201);
  projFresh = bf.project.id;
});

test('IT-113-01: GET /trust reports the risk vocabulary and no confirmation', async () => {
  const [status, body] = await api(portS, tokenS, `/api/projects/${projS}/trust`);
  assert.equal(status, 200);
  assert.equal(body.trust.trust, 'untrusted');
  assert.ok(body.trust.reason);
  assert.equal(body.confirmation, null);
  assert.deepEqual(body.risks.map((r) => r.id), ['script-execution', 'trace-evidence']);
  for (const r of body.risks) assert.ok(r.title && r.detail);
  noLeak(body);
});

test('IT-113-02: strict mode refuses an unconfirmed run with a structured 403', async () => {
  const [status, body] = await api(portS, tokenS, `/api/projects/${projS}/run`, 'POST', {});
  assert.equal(status, 403);
  assert.equal(body.error, 'TRUST_CONFIRMATION_REQUIRED');
  assert.deepEqual(body.risks.map((r) => r.id), ['script-execution', 'trace-evidence']);
  assert.equal(body.trust.trust, 'untrusted');
  noLeak(body);
  // No run record was created by the refusal.
  const [, runs] = await api(portS, tokenS, '/api/runs');
  assert.equal(runs.runs.filter((r) => r.projectId === projS).length, 0);
});

test('IT-113-03: trust alone (no acknowledgement) is not an execution confirmation', async () => {
  const [gs, gb] = await api(portS, tokenS, `/api/projects/${projS}/trust`, 'POST', { trust: 'trusted' });
  assert.equal(gs, 200);
  assert.equal(gb.trust.trust, 'trusted');
  assert.equal(gb.confirmation, null);
  const [status, body] = await api(portS, tokenS, `/api/projects/${projS}/run`, 'POST', {});
  assert.equal(status, 403);
  assert.equal(body.error, 'TRUST_CONFIRMATION_REQUIRED');
});

test('IT-113-04: a partial acknowledgement is refused ATOMICALLY (trust unchanged)', async () => {
  // Revoke first, so the atomicity check can see the trust value stay put.
  await api(portS, tokenS, `/api/projects/${projS}/trust`, 'POST', { trust: 'untrusted', reason: 'reset for the atomicity check' });
  const [status, body] = await api(portS, tokenS, `/api/projects/${projS}/trust`, 'POST', { trust: 'trusted', acknowledge: ['script-execution'] });
  assert.equal(status, 400);
  assert.equal(body.error, 'INVALID_TRUST_ACKNOWLEDGEMENT');
  assert.ok(body.missing.includes('trace-evidence'));
  const [, after] = await api(portS, tokenS, `/api/projects/${projS}/trust`);
  assert.equal(after.trust.trust, 'untrusted', 'the refused request must not change the trust value');
  assert.equal(after.confirmation, null);
  // An unknown id is refused too.
  const [us, ub] = await api(portS, tokenS, `/api/projects/${projS}/trust`, 'POST', { trust: 'trusted', acknowledge: ['script-execution', 'trace-evidence', 'bogus'] });
  assert.equal(us, 400);
  assert.equal(ub.error, 'INVALID_TRUST_ACKNOWLEDGEMENT');
  assert.ok(ub.unknown.includes('bogus'));
});

test('IT-113-05: a complete acknowledgement persists and unlocks the strict run', async () => {
  const [status, body] = await api(portS, tokenS, `/api/projects/${projS}/trust`, 'POST', { trust: 'trusted', acknowledge: ['script-execution', 'trace-evidence'] });
  assert.equal(status, 200);
  assert.ok(body.confirmation);
  assert.deepEqual(body.confirmation.acknowledged, ['script-execution', 'trace-evidence']);
  assert.ok(body.confirmation.at);
  const [rs, rb] = await api(portS, tokenS, `/api/projects/${projS}/run`, 'POST', {});
  assert.equal(rs, 202, JSON.stringify(rb));
  await waitRunTerminal(portS, tokenS, rb.run.id);
});

test('IT-113-06: revocation clears the confirmation and refuses runs in EVERY mode', async () => {
  const [vs, vb] = await api(portS, tokenS, `/api/projects/${projS}/trust`, 'POST', { trust: 'untrusted', reason: 'revoked by the user' });
  assert.equal(vs, 200);
  assert.equal(vb.confirmation, null);
  const [ss, sb] = await api(portS, tokenS, `/api/projects/${projS}/run`, 'POST', {});
  assert.equal(ss, 403);
  assert.equal(sb.error, 'TRUST_CONFIRMATION_REQUIRED');
  // The LEGACY bridge refuses an explicitly untrusted project too.
  await api(portL, tokenL, `/api/projects/${projL}/trust`, 'POST', { trust: 'trusted', acknowledge: ['script-execution', 'trace-evidence'] });
  await api(portL, tokenL, `/api/projects/${projL}/trust`, 'POST', { trust: 'untrusted', reason: 'revoked' });
  const [ls, lb] = await api(portL, tokenL, `/api/projects/${projL}/run`, 'POST', {});
  assert.equal(ls, 403);
  assert.equal(lb.error, 'TRUST_CONFIRMATION_REQUIRED');
  noLeak(lb);
});

test('IT-113-07: the confirmation survives a Bridge restart', async () => {
  await api(portS, tokenS, `/api/projects/${projS}/trust`, 'POST', { trust: 'trusted', acknowledge: ['script-execution', 'trace-evidence'] });
  cpS.kill();
  await exited(cpS);
  cpS = spawnBridge({ port: portS, dataDir: dirS, env: { ATS_TRUST_CONFIRM: 'strict' } });
  await ready(portS);
  tokenS = (await api(portS, '', '/api/session'))[1].token;
  const [, t] = await api(portS, tokenS, `/api/projects/${projS}/trust`);
  assert.ok(t.confirmation, 'the persisted confirmation must survive the restart');
  const [rs, rb] = await api(portS, tokenS, `/api/projects/${projS}/run`, 'POST', {});
  assert.equal(rs, 202, JSON.stringify(rb));
  await waitRunTerminal(portS, tokenS, rb.run.id);
});

test('IT-113-08: legacy contract -- a never-vouched project still runs (frozen baseline)', async () => {
  const [status, body] = await api(portL, tokenL, `/api/projects/${projFresh}/run`, 'POST', {});
  assert.equal(status, 202, JSON.stringify(body));
  await waitRunTerminal(portL, tokenL, body.run.id);
});

test.after(async () => {
  for (const cp of children) { try { cp.kill(); } catch { /* gone */ } }
  await Promise.all(children.map((cp) => exited(cp)));
});