/**
 * ATS-211 -- real Bridge IT of the conflict recovery chain.
 *
 * freePort() + ATS_DATA_DIR isolation + ATS_PORT (no hardcoded port). The
 * chain under test is the one the recovery UI drives:
 *
 *   external change -> 409 with recovery info -> GET current content ->
 *   re-review against the CURRENT hash -> PUT without token REFUSED ->
 *   PUT with the fresh token commits the draft.
 *
 * The ATS-210 review gate is asserted to hold on the recovery path too.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { freePort } from './helpers/free-port.mjs';
import { sha } from '../server/core.mjs';

const root = path.resolve(import.meta.dirname, '..');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'ats211-it-'));
const port = await freePort();
const fixture = path.join(data, 'fixture');
const specRel = 'tests/login.spec.ts';
const specFile = path.join(fixture, specRel);
const original = 'test("login passes", async ({page}) => {});\n';
let cp, token, projectId, baseHash;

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

test('IT-211-SETUP: start bridge and register a fixture project', async () => {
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
  baseHash = (await api(`/api/projects/${projectId}/source?file=${encodeURIComponent(specRel)}`))[1].hash;
});

test('IT-211-01: a normal two-step save still works (the gate is intact)', async () => {
  const proposed = original.replace('passes', 'v1');
  const review = (await api(`/api/projects/${projectId}/source/review`, 'POST', { file: specRel, content: proposed, baseHash }))[1];
  const [status, body] = await api(`/api/projects/${projectId}/source`, 'PUT', { file: specRel, content: proposed, baseHash, confirmToken: review.token });
  assert.equal(status, 200);
  baseHash = body.hash;
  assert.equal(fs.readFileSync(specFile, 'utf8'), proposed);
});

test('IT-211-02: after an external change the review is 409 WITH recovery info', async () => {
  const external = fs.readFileSync(specFile, 'utf8').replace('v1', 'EXTERNAL');
  fs.writeFileSync(specFile, external);
  const [status, body] = await api(`/api/projects/${projectId}/source/review`, 'POST', { file: specRel, content: 'user draft', baseHash });
  assert.equal(status, 409);
  assert.equal(body.error, 'STALE_EDIT_CONFLICT');
  assert.equal(body.file, specRel);
  assert.equal(body.serverHash, sha(external));
  assert.equal(body.token, undefined, 'a stale review issues no token');
  noLeak(body, data, fixture);
});

test('IT-211-03: GET source is the read-only recovery capability and agrees with serverHash', async () => {
  const [status, body] = await api(`/api/projects/${projectId}/source?file=${encodeURIComponent(specRel)}`);
  assert.equal(status, 200);
  assert.match(body.content, /EXTERNAL/);
  const conflict = (await api(`/api/projects/${projectId}/source/review`, 'POST', { file: specRel, content: 'x', baseHash }))[1];
  assert.equal(body.hash, conflict.serverHash);
  noLeak(body, data, fixture);
});

test('IT-211-04: re-review against the CURRENT hash yields the comparison diff and a fresh token', async () => {
  const server = (await api(`/api/projects/${projectId}/source?file=${encodeURIComponent(specRel)}`))[1];
  const draft = server.content.replace('EXTERNAL', 'USER DRAFT');
  const [status, body] = await api(`/api/projects/${projectId}/source/review`, 'POST', { file: specRel, content: draft, baseHash: server.hash });
  assert.equal(status, 200);
  assert.equal(body.changed, true);
  assert.match(body.diff, /^-.*EXTERNAL/m, 'the diff shows the server side');
  assert.match(body.diff, /^\+.*USER DRAFT/m, 'the diff shows the draft side');
  assert.ok(body.token);
  assert.equal(fs.readFileSync(specFile, 'utf8'), server.content, 'review must not write');
});

test('IT-211-05: the recovery PUT without a token is REVIEW_REQUIRED and writes nothing', async () => {
  const server = (await api(`/api/projects/${projectId}/source?file=${encodeURIComponent(specRel)}`))[1];
  const [status, body] = await api(`/api/projects/${projectId}/source`, 'PUT', { file: specRel, content: 'BYPASS ATTEMPT', baseHash: server.hash });
  assert.equal(status, 400);
  assert.equal(body.error, 'REVIEW_REQUIRED');
  assert.equal(fs.readFileSync(specFile, 'utf8'), server.content);
});

test('IT-211-06: the recovery PUT with the fresh token commits the draft', async () => {
  const server = (await api(`/api/projects/${projectId}/source?file=${encodeURIComponent(specRel)}`))[1];
  const draft = server.content.replace('EXTERNAL', 'RECOVERED DRAFT');
  const review = (await api(`/api/projects/${projectId}/source/review`, 'POST', { file: specRel, content: draft, baseHash: server.hash }))[1];
  const [status, body] = await api(`/api/projects/${projectId}/source`, 'PUT', { file: specRel, content: draft, baseHash: server.hash, confirmToken: review.token });
  assert.equal(status, 200);
  assert.equal(fs.readFileSync(specFile, 'utf8'), draft);
  baseHash = body.hash;
});

test('IT-211-07: a commit-point conflict is also recoverable and consumes the token', async () => {
  const before = fs.readFileSync(specFile, 'utf8');
  const draft = before.replace('RECOVERED DRAFT', 'SECOND DRAFT');
  const review = (await api(`/api/projects/${projectId}/source/review`, 'POST', { file: specRel, content: draft, baseHash }))[1];
  // The external write lands AFTER the review, BEFORE the PUT.
  const external = before + '// landed after review\n';
  fs.writeFileSync(specFile, external);
  const [status, body] = await api(`/api/projects/${projectId}/source`, 'PUT', { file: specRel, content: draft, baseHash, confirmToken: review.token });
  assert.equal(status, 409);
  assert.equal(body.error, 'STALE_EDIT_CONFLICT');
  assert.equal(body.serverHash, sha(external));
  assert.equal(fs.readFileSync(specFile, 'utf8'), external, 'the external bytes are not overwritten');
  noLeak(body, data, fixture);
  // The token was consumed: replaying it (even with the refreshed baseHash)
  // must go through a FRESH review.
  const [replayStatus, replay] = await api(`/api/projects/${projectId}/source`, 'PUT', { file: specRel, content: draft, baseHash: sha(external), confirmToken: review.token });
  assert.equal(replayStatus, 400);
  assert.equal(replay.error, 'REVIEW_REQUIRED');
  assert.equal(fs.readFileSync(specFile, 'utf8'), external);
});

test('IT-211-08: the reload path is pure read -- GET hands over exactly the server bytes', async () => {
  const [status, body] = await api(`/api/projects/${projectId}/source?file=${encodeURIComponent(specRel)}`);
  assert.equal(status, 200);
  assert.equal(body.content, fs.readFileSync(specFile, 'utf8'));
  assert.equal(body.hash, sha(body.content));
  // A reload issues no write: the file is byte-identical afterwards.
  assert.equal(fs.readFileSync(specFile, 'utf8'), body.content);
});

test('IT-211-09: recovery works for a second conflict round (no one-shot state)', async () => {
  const current = (await api(`/api/projects/${projectId}/source?file=${encodeURIComponent(specRel)}`))[1];
  fs.writeFileSync(specFile, current.content + '// external again\n');
  const stale = await api(`/api/projects/${projectId}/source/review`, 'POST', { file: specRel, content: 'draft2', baseHash: current.hash });
  assert.equal(stale[0], 409);
  const server = (await api(`/api/projects/${projectId}/source?file=${encodeURIComponent(specRel)}`))[1];
  assert.equal(server.hash, stale[1].serverHash);
  const draft = server.content + '// my second draft\n';
  const review = (await api(`/api/projects/${projectId}/source/review`, 'POST', { file: specRel, content: draft, baseHash: server.hash }))[1];
  const [status] = await api(`/api/projects/${projectId}/source`, 'PUT', { file: specRel, content: draft, baseHash: server.hash, confirmToken: review.token });
  assert.equal(status, 200);
  assert.equal(fs.readFileSync(specFile, 'utf8'), draft);
});

test('IT-211-CLEANUP: stop bridge', () => {
  if (cp) cp.kill();
  fs.rmSync(data, { recursive: true, force: true });
});