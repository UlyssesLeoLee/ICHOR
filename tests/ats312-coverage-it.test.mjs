/**
 * ATS-312 -- the coverage API: integration test over real HTTP.
 *
 * `server/index.mjs` is owned by the integrator and is NOT modified by
 * this ticket, so the integration surface is the EXPORTED handler mounted
 * on a real HTTP server the way the integrator will mount it: AFTER the
 * `/api/` session-token gate, before the fallback (docs/57 §6).
 *
 * THE FULL CHAIN: fixture tree -> GET /api/coverage -> the three buckets
 * -> the reconciliation recomputed from the detail -> the three export
 * formats, whose CSV detail recounts to the same totals.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';

import { freePort } from './helpers/free-port.mjs';
import { createCoverageHandler, CSV_HEADER } from '../server/traceability/coverage.mjs';
import { makeFixture, coverageRuns } from '../tools/ats312-probes/fixture.mjs';

const fixture = makeFixture();
const port = await freePort();
const TOKEN = 'ats312-it-token';
const coverage = createCoverageHandler({ store: { runs: coverageRuns() }, root: fixture });

// The mini bridge: token gate first (the Bridge's existing rule), then the
// coverage handler, then the fallback -- exactly the integrator's mount.
const server = http.createServer(async (req, res) => {
  const p = new URL(req.url, 'http://127.0.0.1').pathname;
  if (p.startsWith('/api/') && req.headers['x-ats-token'] !== TOKEN) {
    res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'INVALID_SESSION' }));
    return;
  }
  if (await coverage(req, res)) return;
  res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ error: 'FALLTHROUGH' }));
});
await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));

async function api(path, { method = 'GET', auth = true } = {}) {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: auth ? { 'X-ATS-Token': TOKEN } : {},
  });
  return [r.status, await r.json()];
}

test('IT-ATS312-001: the coverage API needs the session token (the gate the integrator keeps)', async () => {
  const [status, body] = await api('/api/coverage', { auth: false });
  assert.equal(status, 401);
  assert.equal(body.error, 'INVALID_SESSION');
});

test('IT-ATS312-002: GET /api/coverage answers the matrix with the three buckets and the reconciliation', async () => {
  const [status, body] = await api('/api/coverage');
  assert.equal(status, 200);
  assert.deepEqual(body.totals, { requirements: 6, covered: 2, unverified: 3, failed: 1 });
  assert.equal(body.reconciliation.ok, true);
  const fr3 = body.rows.find((r) => r.requirement === 'FR-003');
  assert.equal(fr3.bucket, 'failed', 'the old-pass-new-fail requirement is FAILED over HTTP');
  assert.equal(fr3.cases[0].latestRun.key, 'run-new-fail');
});

test('IT-ATS312-003: THE RECOMPUTATION -- the totals are re-derived from the served detail, independently', async () => {
  const [, body] = await api('/api/coverage');
  const recount = { requirements: body.rows.length, covered: 0, unverified: 0, failed: 0 };
  for (const r of body.rows) {
    if (!r.cases.length) { recount.unverified += 1; continue; }
    if (r.cases.some((c) => c.state === 'failed')) recount.failed += 1;
    else if (r.cases.every((c) => c.state === 'covered')) recount.covered += 1;
    else recount.unverified += 1;
  }
  assert.deepEqual(recount, body.totals, 'a reader can recompute every total from the rows alone');
  assert.deepEqual(recount, body.reconciliation.recomputed);
});

test('IT-ATS312-004: the JSON export envelope carries the exact matrix bytes', async () => {
  const [, matrix] = await api('/api/coverage');
  const [status, env] = await api('/api/coverage/export?format=json');
  assert.equal(status, 200);
  assert.equal(env.format, 'json');
  assert.equal(env.filename, 'coverage-matrix.json');
  assert.match(env.mediaType, /application\/json/);
  assert.deepEqual(JSON.parse(env.content), matrix);
});

test('IT-ATS312-005: the CSV export detail recounts to the same totals (one row per requirement-case pair)', async () => {
  const [, matrix] = await api('/api/coverage');
  const [status, env] = await api('/api/coverage/export?format=csv');
  assert.equal(status, 200);
  assert.match(env.mediaType, /text\/csv/);
  const lines = env.content.trimEnd().split('\n');
  assert.equal(lines[0], CSV_HEADER.join(','));
  const detail = lines.slice(1).map((l) => l.split(','));
  assert.equal(detail.length, matrix.rows.reduce((n, r) => n + Math.max(1, r.cases.length), 0));
  const perBucket = new Map();
  for (const [req, , bucket] of detail) {
    if (!perBucket.has(bucket)) perBucket.set(bucket, new Set());
    perBucket.get(bucket).add(req);
  }
  assert.equal(perBucket.get('covered').size, matrix.totals.covered);
  assert.equal(perBucket.get('unverified').size, matrix.totals.unverified);
  assert.equal(perBucket.get('failed').size, matrix.totals.failed);
});

test('IT-ATS312-006: the Markdown export carries the verdict and the failure detail', async () => {
  const [status, env] = await api('/api/coverage/export?format=md');
  assert.equal(status, 200);
  assert.match(env.mediaType, /text\/markdown/);
  assert.ok(env.content.includes('对账一致'));
  assert.ok(env.content.includes('### FR-003 — failed'));
  assert.ok(env.content.includes('run-new-fail'));
});

test('IT-ATS312-007: an unknown export format is a coded 400', async () => {
  const [status, body] = await api('/api/coverage/export?format=xlsx');
  assert.equal(status, 400);
  assert.equal(body.error, 'COVERAGE_UNKNOWN_FORMAT');
});

test('IT-ATS312-008: wrong methods are 405, unknown subpaths 404, foreign paths fall through', async () => {
  const [s1, b1] = await api('/api/coverage', { method: 'POST' });
  assert.equal(s1, 405);
  assert.equal(b1.error, 'METHOD_NOT_ALLOWED');
  const [s2, b2] = await api('/api/coverage/teleport');
  assert.equal(s2, 404);
  assert.equal(b2.error, 'NOT_FOUND');
  const [s3, b3] = await api('/api/other');
  assert.equal(s3, 404);
  assert.equal(b3.error, 'FALLTHROUGH', 'the handler returned false and the fallback answered');
});

test('IT-ATS312-009: an internal failure is redacted -- no message, no absolute path', async () => {
  const bad = createCoverageHandler({
    store: { get runs() { throw new Error(`boom at ${fixture}`); } },
    root: fixture,
  });
  const req = { url: '/api/coverage', method: 'GET', headers: {} };
  let status = null;
  let payload = '';
  const res = {
    writeHead(s) { status = s; },
    end(text) { payload = text; },
    setHeader() {},
  };
  const handled = await bad(req, res);
  assert.equal(handled, true);
  assert.equal(status, 500);
  assert.equal(JSON.parse(payload).error, 'COVERAGE_INTERNAL_ERROR');
  assert.ok(!payload.includes(fixture), 'the absolute path never leaks');
  assert.ok(!payload.includes('boom'), 'the internal message never leaks');
});

test('IT-ATS312-010: the mini bridge shuts down', async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(fixture, { recursive: true, force: true });
});