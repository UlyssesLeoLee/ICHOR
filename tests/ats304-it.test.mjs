/**
 * ATS-304 / ai-engine-evidence/v1 -- real Bridge integration & negative controls.
 * freePort() + isolated ATS_DATA_DIR, no hardcoded port.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { freePort } from './helpers/free-port.mjs';

const root = path.resolve(import.meta.dirname, '..');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'ats304-it-'));
const port = await freePort();
let cp, token;

async function api(endpoint, method = 'GET', payload, withToken = true) {
  const r = await fetch(`http://127.0.0.1:${port}${endpoint}`, {
    method,
    headers: { ...(withToken ? { 'X-ATS-Token': token } : {}), 'Content-Type': 'application/json' },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  return [r.status, await r.json()];
}
const HUMAN = { actor: 'alice-qa', timestamp: '2026-12-29T00:00:00.000Z' };

test('IT-304-SETUP: bridge boots on freePort with engine adapter wired', async () => {
  cp = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: path.join(data, 'state') },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  for (let i = 0; i < 300; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) })).ok) break; } catch {}
    await new Promise(r => setTimeout(r, 40));
  }
  token = (await api('/api/session'))[1].token;
  assert.ok(token);
});

test('IT-304-01: engine routes sit behind the session token gate', async () => {
  for (const ep of ['/api/engines/contract', '/api/engines/runs', '/api/engines/query', '/api/engines/release']) {
    const [s, b] = await api(ep, 'GET', undefined, false);
    assert.equal(s, 401, ep);
    assert.equal(b.error, 'INVALID_SESSION', ep);
  }
});

test('IT-304-02: contract describes dual-engine boundary', async () => {
  const [s, c] = await api('/api/engines/contract');
  assert.equal(s, 200);
  assert.equal(c.contract, 'ai-engine-evidence/v1');
  assert.deepEqual(c.engines, ['playwright', 'wdio']);
  assert.equal(c.preservesNativeAttachments, true);
});

test('IT-304-03: Playwright + WDIO runs, attempts and native evidence unify over HTTP', async () => {
  const [sp, pw] = await api('/api/engines/runs', 'POST', {
    ...HUMAN, engine: 'playwright', runKey: 'pw-run-1', projectId: 'examples/sample-playwright',
    native: { reporter: 'junit' },
  });
  assert.equal(sp, 201);
  const [sw, wdio] = await api('/api/engines/runs', 'POST', {
    ...HUMAN, engine: 'wdio', runKey: 'wdio-run-1', projectId: 'examples/sample-playwright',
    native: { service: 'tauri', platformName: 'windows' },
  });
  assert.equal(sw, 201);
  assert.notEqual(pw.id, wdio.id);
  const [sa1, a1] = await api(`/api/engines/runs/${pw.id}/attempts`, 'POST', {
    ...HUMAN, caseUid: 'tc_1', status: 'flaky', retry: 1, durationMs: 210,
    evidence: [{ kind: 'trace', uri: 'evidence/pw-run-1/trace.zip', sha256: 'a'.repeat(64),
      engineNative: { steps: 7 } }],
    engineNative: { workerIndex: 0 },
  });
  assert.equal(sa1, 201);
  const [sa2, a2] = await api(`/api/engines/runs/${wdio.id}/attempts`, 'POST', {
    ...HUMAN, caseUid: 'tc_1', status: 'passed', retry: 0, durationMs: 88,
    evidence: [{ kind: 'screenshot', uri: 'evidence/wdio-run-1/window.png', sha256: 'b'.repeat(64),
      engineNative: { windowTitle: 'AI Test Studio' } }],
    engineNative: { sessionId: 'wdio-1' },
  });
  assert.equal(sa2, 201);
  const [sq, q] = await api('/api/engines/query');
  assert.equal(sq, 200);
  assert.equal(q.summary.runs, 2);
  assert.equal(q.summary.attempts, 2);
  assert.equal(q.summary.flaky, 1);
  assert.equal(q.summary.evidence, 2);
  assert.equal(q.evidence.find(e => e.engine === 'wdio').engineNative.windowTitle, 'AI Test Studio');
  const [sq2, q2] = await api('/api/engines/query?engine=wdio&status=passed');
  assert.equal(sq2, 200);
  assert.equal(q2.summary.attempts, 1);
  assert.equal(q2.rows[0].engineNative.sessionId, 'wdio-1');
  const [sr, one] = await api(`/api/engines/runs/${pw.id}`);
  assert.equal(sr, 200);
  assert.equal(one.integrity, true);
  assert.equal(one.attempts.length, 1);
});

test('IT-304-04: forbidden auto actions and unknown runs are refused', async () => {
  for (const key of ['autoCommit', 'autoMerge', 'autoRelease', 'release', 'bypass', 'forcePass']) {
    const [s, b] = await api('/api/engines/runs', 'POST', { ...HUMAN, engine: 'playwright', runKey: 'x', [key]: true });
    assert.equal(s, 403, key);
    assert.equal(b.error, 'ENGINE_HUMAN_ONLY_REQUIRED', key);
  }
  const [s2, b2] = await api('/api/engines/release', 'POST', { ...HUMAN });
  assert.equal(s2, 403);
  assert.equal(b2.error, 'ENGINE_HUMAN_ONLY_REQUIRED');
  const [s3, b3] = await api('/api/engines/runs/nonexistent/attempts', 'POST', { ...HUMAN, caseUid: 'c', status: 'passed' });
  assert.equal(s3, 404);
  assert.equal(b3.error, 'ENGINE_UNKNOWN_RUN');
  const [s4] = await api('/api/health');
  assert.equal(s4, 200);
});

test('IT-304-TEARDOWN: stop isolated bridge', () => { if (cp && !cp.killed) cp.kill('SIGTERM'); });
