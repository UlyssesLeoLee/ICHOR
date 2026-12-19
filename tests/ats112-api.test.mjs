import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { freePort } from './helpers/free-port.mjs';

const root = path.resolve(import.meta.dirname, '..');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'ats112-api-'));
const port = await freePort();
let cp, token, projectId, runId;

async function ready() {
  for (let i = 0; i < 400; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) })).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('server did not boot');
}
async function api(endpoint, method = 'GET', payload) {
  const r = await fetch(`http://127.0.0.1:${port}` + endpoint, {
    method,
    headers: { 'X-ATS-Token': token, 'Content-Type': 'application/json' },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  return [r.status, await r.json()];
}
const noLeak = (body, ...paths) => {
  const text = JSON.stringify(body);
  for (const p of paths) assert.equal(text.includes(p), false, `response leaked ${p}: ${text}`);
};

test('IT-API-112-SETUP: start bridge and register a fixture project', async () => {
  const fixture = path.join(data, 'fixture');
  fs.mkdirSync(path.join(fixture, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(fixture, 'package.json'), '{}');
  fs.writeFileSync(path.join(fixture, 'playwright.config.ts'), 'export default {}');
  fs.writeFileSync(path.join(fixture, 'tests', 'login.spec.ts'), 'test("login passes", async ({page}) => {});\n');
  cp = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: path.join(data, 'state') },
    stdio: 'ignore',
  });
  await ready();
  token = (await api('/api/session'))[1].token;
  assert.ok(token);
  const [status, body] = await api('/api/projects', 'POST', { path: fixture });
  assert.equal(status, 201);
  projectId = body.project.id;
});

test('IT-API-112-01: registering a missing path is 400 with no host path', async () => {
  const missing = path.join(data, 'definitely-missing');
  const [status, body] = await api('/api/projects', 'POST', { path: missing });
  assert.equal(status, 400);
  assert.equal(body.error, 'PROJECT_PATH_NOT_FOUND');
  noLeak(body, data, missing);
});

test('IT-API-112-02: registering a file instead of a directory is 400', async () => {
  const file = path.join(data, 'fixture', 'package.json');
  const [status, body] = await api('/api/projects', 'POST', { path: file });
  assert.equal(status, 400);
  assert.equal(body.error, 'NOT_A_DIRECTORY');
  noLeak(body, data, file);
});

test('IT-API-112-03: stopping a terminal run is 400, not 500', async () => {
  // No local Playwright install: the run goes straight to a terminal `error`
  // state, which is exactly the case that used to fall through to 500.
  const [created, body] = await api(`/api/projects/${projectId}/run`, 'POST', {});
  assert.equal(created, 202);
  runId = body.run.id;
  const [status, answer] = await api(`/api/runs/${runId}/stop`, 'POST');
  assert.equal(status, 400);
  assert.equal(answer.error, 'RUN_NOT_ACTIVE');
  noLeak(answer, data);
});

test('IT-API-112-04: a missing artifact is 404 with no data-directory path', async () => {
  const [status, body] = await api(`/api/runs/${runId}/artifact?file=${encodeURIComponent('missing.json')}`);
  assert.equal(status, 404);
  assert.equal(body.error, 'ARTIFACT_NOT_FOUND');
  noLeak(body, data);
});

test('IT-API-112-CLEANUP: stop bridge', () => {
  if (cp) cp.kill();
  fs.rmSync(data, { recursive: true, force: true });
});
