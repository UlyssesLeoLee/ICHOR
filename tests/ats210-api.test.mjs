import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { freePort } from './helpers/free-port.mjs';

const root = path.resolve(import.meta.dirname, '..');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'ats210-api-'));
const port = await freePort();
const fixture = path.join(data, 'fixture');
const specRel = 'tests/login.spec.ts';
const specFile = path.join(fixture, specRel);
const original = 'test("login passes", async ({page}) => {});\n';
let cp, token, projectId, sourceHash;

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

test('IT-API-210-SETUP: start bridge and register a fixture project', async () => {
  fs.mkdirSync(path.join(fixture, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(fixture, 'package.json'), '{}');
  fs.writeFileSync(path.join(fixture, 'playwright.config.ts'), 'export default {}');
  fs.writeFileSync(specFile, original);
  cp = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: path.join(data, 'state') },
    stdio: 'ignore',
  });
  await ready();
  token = (await api('/api/session'))[1].token;
  const [status, body] = await api('/api/projects', 'POST', { path: fixture });
  assert.equal(status, 201);
  projectId = body.project.id;
  sourceHash = (await api(`/api/projects/${projectId}/source?file=${encodeURIComponent(specRel)}`))[1].hash;
});

test('IT-API-210-01: review returns a diff and token without writing', async () => {
  const proposed = original.replace('passes', 'still passes');
  const [status, body] = await api(`/api/projects/${projectId}/source/review`, 'POST', { file: specRel, content: proposed, baseHash: sourceHash });
  assert.equal(status, 200);
  assert.equal(body.changed, true);
  assert.equal(body.hunks, 1);
  assert.match(body.diff, /^(-|\+)/m);
  assert.ok(body.token);
  assert.ok(body.expiresAt);
  assert.equal(fs.readFileSync(specFile, 'utf8'), original, 'review must not write');
  noLeak(body, data, fixture);
});

test('IT-API-210-02: PUT without a token is 400 and does not write', async () => {
  const proposed = original.replace('passes', 'NO TOKEN');
  const [status, body] = await api(`/api/projects/${projectId}/source`, 'PUT', { file: specRel, content: proposed, baseHash: sourceHash });
  assert.equal(status, 400);
  assert.equal(body.error, 'REVIEW_REQUIRED');
  assert.equal(fs.readFileSync(specFile, 'utf8'), original);
});

test('IT-API-210-03: a valid token commits the reviewed bytes', async () => {
  const proposed = original.replace('passes', 'COMMITTED');
  const review = (await api(`/api/projects/${projectId}/source/review`, 'POST', { file: specRel, content: proposed, baseHash: sourceHash }))[1];
  const [status, body] = await api(`/api/projects/${projectId}/source`, 'PUT', { file: specRel, content: proposed, baseHash: sourceHash, confirmToken: review.token });
  assert.equal(status, 200);
  assert.equal(body.file, specRel);
  assert.ok(body.hash);
  assert.equal(fs.readFileSync(specFile, 'utf8'), proposed);
  sourceHash = body.hash;
});

test('IT-API-210-04: a token is bound to exact content', async () => {
  const onDisk = fs.readFileSync(specFile, 'utf8');
  const seen = onDisk.replace('COMMITTED', 'SEEN');
  const review = (await api(`/api/projects/${projectId}/source/review`, 'POST', { file: specRel, content: seen, baseHash: sourceHash }))[1];
  // The bytes are changed AFTER review but the token is replayed. The server
  // binds the token to the reviewed content hash, so this must be refused and
  // the file must stay exactly as it was on disk.
  const tampered = seen + '\n// injected after review\n';
  const [status, body] = await api(`/api/projects/${projectId}/source`, 'PUT', { file: specRel, content: tampered, baseHash: sourceHash, confirmToken: review.token });
  assert.equal(status, 400);
  assert.equal(body.error, 'REVIEW_REQUIRED');
  assert.equal(fs.readFileSync(specFile, 'utf8'), onDisk);
});

test('IT-API-210-05: a token is single-use', async () => {
  const proposed = 'test("single use", async ({page}) => {});\n';
  const review = (await api(`/api/projects/${projectId}/source/review`, 'POST', { file: specRel, content: proposed, baseHash: sourceHash }))[1];
  const first = await api(`/api/projects/${projectId}/source`, 'PUT', { file: specRel, content: proposed, baseHash: sourceHash, confirmToken: review.token });
  assert.equal(first[0], 200);
  sourceHash = first[1].hash;
  const second = await api(`/api/projects/${projectId}/source`, 'PUT', { file: specRel, content: proposed, baseHash: sourceHash, confirmToken: review.token });
  assert.equal(second[0], 400);
  assert.equal(second[1].error, 'REVIEW_REQUIRED');
});

test('IT-API-210-06: a stale baseHash review is 409 and issues no token', async () => {
  const [status, body] = await api(`/api/projects/${projectId}/source/review`, 'POST', { file: specRel, content: 'x', baseHash: '0'.repeat(64) });
  assert.equal(status, 409);
  assert.equal(body.error, 'STALE_EDIT_CONFLICT');
});

test('IT-API-210-CLEANUP: stop bridge', () => {
  if (cp) cp.kill();
  fs.rmSync(data, { recursive: true, force: true });
});
