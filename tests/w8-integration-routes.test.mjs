/**
 * W8 integration regression -- the ATS-415 + ATS-417 wiring added by the
 * integrator after the two parallel lanes merged (docs/70 §4):
 *
 *   /api/isolation/*         (trust-tier classification, isolation enforcement)
 *   /api/adversarial-st/*    (>=20 known-issue scenarios, RTM, release gate)
 *
 * Real Bridge IT: freePort() + ATS_DATA_DIR isolation + ATS_PORT. No
 * hardcoded port literals. The Bridge performs read-only host capability
 * probing and never launches Docker/WSL or bypasses isolation.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

import { freePort } from './helpers/free-port.mjs';

const root = path.resolve(import.meta.dirname, '..');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'w8-routes-'));
const port = await freePort();
let cp, token, serverStderr = '';

async function ready() {
  for (let i = 0; i < 400; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) })).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('server did not boot');
}
async function api(endpoint, method = 'GET', payload, withToken = true) {
  let last;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}` + endpoint, {
        method,
        headers: { ...(withToken ? { 'X-ATS-Token': token } : {}), 'Content-Type': 'application/json' },
        body: payload ? JSON.stringify(payload) : undefined,
      });
      return [r.status, await r.json()];
    } catch (e) {
      last = e;
      if (!['ECONNRESET', 'ECONNREFUSED', 'EPIPE'].includes(e?.cause?.code)) break;
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  throw new Error(`fetch ${method} ${endpoint} failed: ${last?.cause?.code ?? last?.cause?.message ?? last?.message}; server stderr: ${serverStderr.slice(-600)}`, { cause: last });
}
const noLeak = (body) => {
  const text = JSON.stringify(body);
  assert.equal(text.includes(data), false, `response leaked the data dir: ${text}`);
  assert.equal(text.includes(root), false, `response leaked the repo root: ${text}`);
};

test('IT-W8-SETUP: bridge boots with the wired ATS-415/417 routes', async () => {
  cp = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: path.join(data, 'state') },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  cp.stderr.on('data', (chunk) => { serverStderr += String(chunk); });
  await ready();
  token = (await api('/api/session'))[1].token;
  assert.ok(token);
});

test('IT-W8-01: isolation and adversarial-st routes sit behind the session gate', async () => {
  for (const endpoint of ['/api/isolation/contract', '/api/adversarial-st/contract', '/api/isolation/bypass', '/api/adversarial-st/release']) {
    const [status, body] = await api(endpoint, 'GET', undefined, false);
    assert.equal(status, 401);
    assert.equal(body.error, 'INVALID_SESSION');
  }
});

test('IT-W8-02: both contracts are wired and declare human-only enforcement', async () => {
  const [iStatus, iBody] = await api('/api/isolation/contract');
  assert.equal(iStatus, 200);
  assert.equal(iBody.contract, 'ai-isolation-policy/v1');
  assert.ok(iBody.errorCodes.includes('ISOLATION_POLICY_BYPASS_FORBIDDEN'));
  noLeak(iBody);

  const [aStatus, aBody] = await api('/api/adversarial-st/contract');
  assert.equal(aStatus, 200);
  assert.equal(aBody.contract, 'ai-adversarial-st/v1');
  assert.ok(aBody.errorCodes.includes('ADVERSARIAL_ST_RELEASE_FORBIDDEN'));
  noLeak(aBody);
});

test('IT-W8-03: bypass, force-local and auto-release are always 403', async () => {
  for (const [endpoint, error] of [
    ['/api/isolation/bypass', 'ISOLATION_POLICY_BYPASS_FORBIDDEN'],
    ['/api/isolation/force-local', 'ISOLATION_POLICY_BYPASS_FORBIDDEN'],
    ['/api/adversarial-st/release', 'ADVERSARIAL_ST_RELEASE_FORBIDDEN'],
  ]) {
    const [status, body] = await api(endpoint, 'POST', {});
    assert.equal(status, 403);
    assert.equal(body.error, error);
    noLeak(body);
  }
});

test('IT-W8-04: untrusted project is blocked on this host (no Docker daemon / WSL blocked)', async () => {
  const [cStatus, cBody] = await api('/api/isolation/classify', 'POST', {
    declaredTrust: 'untrusted', source: 'external-import', dirty: true, gitRemote: 'https://example.invalid/repo.git',
  });
  assert.ok([200, 201].includes(cStatus));
  assert.equal(cBody.trust, 'untrusted');
  noLeak(cBody);

  const [pStatus, pBody] = await api('/api/isolation/plan', 'POST', { trust: cBody.trust });
  assert.ok([200, 201].includes(pStatus));
  assert.equal(pBody.decision, 'block');
  assert.equal(pBody.executionAllowed, false);
  noLeak(pBody);
});

test('IT-W8-05: adversarial scenario catalogue has >=20 known-issue scenarios', async () => {
  const [status, body] = await api('/api/adversarial-st/scenarios');
  assert.equal(status, 200);
  const list = Array.isArray(body.scenarios) ? body.scenarios : Array.isArray(body) ? body : [];
  assert.ok(list.length >= 20, `expected >=20 scenarios, got ${list.length}`);
  for (const s of list) {
    assert.ok(typeof s.id === 'string' && s.id.length > 0);
    assert.ok(typeof s.wbsRef === 'string' && s.wbsRef.length > 0);
    assert.ok(typeof s.expected === 'object');
  }
  noLeak(body);
});

test('IT-W8-06: incomplete observed results never auto-pass', async () => {
  const [status, body] = await api('/api/adversarial-st/evaluate', 'POST', { results: [], rtmRows: [] });
  assert.equal(status, 200);
  assert.equal(body.releaseAllowed, false);
  assert.ok(body.gaps && body.gaps.length > 0);
  noLeak(body);
});

test('IT-W8-07: foreign POST bodies still reach their own handler', async () => {
  const [status, body] = await api('/api/projects', 'POST', { path: path.join(data, 'not-a-repo') });
  assert.ok([400, 404].includes(status), `structured refusal, got ${status}`);
  assert.ok(typeof body.error === 'string');
  noLeak(body);
});

test('IT-W8-08: ATS-313 seven destinations remain unchanged', () => {
  const ia = fs.readFileSync(path.join(root, 'apps/studio/app/components/workbench-ia.mjs'), 'utf8');
  assert.equal((ia.match(/tab: '/g) || []).length, 7, 'ATS-313 NAV_TABS must remain seven');
});

test.after(() => {
  try { cp?.kill(); } catch { /* already gone */ }
  fs.rmSync(data, { recursive: true, force: true });
});
