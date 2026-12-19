/**
 * ATS-309 -- the impact API: integration test over real HTTP.
 *
 * `server/index.mjs` is owned by another lane and is NOT modified by this
 * ticket, so the integration surface here is the EXPORTED handler mounted
 * on a real HTTP server the way the integrator will mount it: AFTER the
 * `/api/` session-token gate, before the fallback. The test proves the
 * wiring contract (docs/47 §6): the handler answers its three routes,
 * returns false for foreign paths, and codes its errors.
 *
 * THE FULL CHAIN THE ACCEPTANCE CRITERION ASKS FOR
 * ------------------------------------------------
 *   import the fixture (the handler builds the graph from the tree)
 *   -> change the requirement (update-node with a new content hash)
 *   -> the impact set with review-required marks
 *   -> the incremental validation's structured issue list.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';

import { freePort } from './helpers/free-port.mjs';
import { createImpactHandler, REVIEW_STATUS } from '../server/traceability/impact.mjs';
import { makeFixture, contentChange } from '../tools/ats309-probes/fixture.mjs';

const fixture = makeFixture();
const port = await freePort();
const TOKEN = 'ats309-it-token';
const impact = createImpactHandler({ store: { runs: [] }, root: fixture });

// The mini bridge: the token gate first (the Bridge's existing rule),
// then the impact handler, then the fallback. This is exactly the mount
// the integrator performs in server/index.mjs.
const server = http.createServer(async (req, res) => {
  const p = new URL(req.url, 'http://127.0.0.1').pathname;
  if (p.startsWith('/api/') && req.headers['x-ats-token'] !== TOKEN) {
    res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'INVALID_SESSION' }));
    return;
  }
  if (await impact(req, res)) return;
  res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ error: 'FALLTHROUGH' }));
});
await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));

async function api(path, { method = 'GET', body = undefined, auth = true } = {}) {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: {
      ...(auth ? { 'X-ATS-Token': TOKEN } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
  });
  return [r.status, await r.json()];
}

test('IT-ATS309-001: the impact API needs the session token (the gate the integrator keeps)', async () => {
  const [status, body] = await api('/api/impact?requirement=FR-001', { auth: false });
  assert.equal(status, 401);
  assert.equal(body.error, 'INVALID_SESSION');
});

test('IT-ATS309-002: GET /api/impact without a requirement is a coded 400', async () => {
  const [status, body] = await api('/api/impact');
  assert.equal(status, 400);
  assert.equal(body.error, 'REQUIREMENT_REQUIRED');
});

test('IT-ATS309-003: GET /api/impact walks the fixture chain and marks the tests', async () => {
  const [status, body] = await api('/api/impact?requirement=FR-001');
  assert.equal(status, 200);
  assert.equal(body.found, true);
  assert.equal(body.changed, true);
  assert.deepEqual(body.testcases.map((t) => t.key).sort(), ['UT-IMP-001', 'UT-IMP-002']);
  assert.ok(body.testcases.every((t) => t.reviewStatus === REVIEW_STATUS.REVIEW_REQUIRED));
  assert.ok(body.scripts.length > 0 && body.runs.length > 0 && body.evidence.length > 0);
  assert.ok(body.contentHash, 'the answer carries the content hash the caller can hold');
});

test('IT-ATS309-004: GET with the CURRENT hash answers changed:false', async () => {
  const [, first] = await api('/api/impact?requirement=FR-001');
  const [status, body] = await api(`/api/impact?requirement=FR-001&hash=${first.contentHash}`);
  assert.equal(status, 200);
  assert.equal(body.changed, false);
  assert.equal(body.summary.reviewRequired, 0);
});

test('IT-ATS309-005: an unknown requirement is reported, not an empty set', async () => {
  const [status, body] = await api('/api/impact?requirement=FR-999');
  assert.equal(status, 200);
  assert.equal(body.found, false);
  assert.match(body.reason, /FR-999/);
});

test('IT-ATS309-006: POST validate with no changes validates the imported fixture ok', async () => {
  const [status, body] = await api('/api/impact/validate', { method: 'POST', body: { changes: [] } });
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.deepEqual(body.issues, []);
});

test('IT-ATS309-007: POST validate reports the dangling references a removal leaves', async () => {
  const [status, body] = await api('/api/impact/validate', {
    method: 'POST',
    body: { changes: [{ op: 'remove-node', kind: 'testcase', key: 'UT-IMP-002' }] },
  });
  assert.equal(status, 200);
  assert.equal(body.ok, false);
  const dangling = body.issues.filter((i) => i.kind === 'dangling-reference');
  assert.ok(dangling.length > 0);
  assert.ok(dangling.every((i) => i.introduced));
  assert.ok(body.delta.removedNodes.length === 1);
});

test('IT-ATS309-008: THE FULL CHAIN -- change the requirement, get the marks and the validation', async () => {
  const [status, body] = await api('/api/impact/assess', {
    method: 'POST',
    body: { requirement: 'FR-001', changes: [contentChange()] },
  });
  assert.equal(status, 200);
  assert.equal(body.reason, 'content-changed');
  assert.equal(body.summary.reviewRequired, 2);
  assert.ok(body.testcases.every((t) => t.reviewStatus === REVIEW_STATUS.REVIEW_REQUIRED));
  assert.equal(body.validation.ok, true);
});

test('IT-ATS309-009: one assess call answers BOTH questions when the change breaks structure', async () => {
  const [status, body] = await api('/api/impact/assess', {
    method: 'POST',
    body: {
      requirement: 'FR-001',
      changes: [
        contentChange(),
        { op: 'remove-node', kind: 'testcase', key: 'UT-IMP-002' },
      ],
    },
  });
  assert.equal(status, 200);
  assert.equal(body.changed, true);
  assert.ok(body.summary.reviewRequired >= 1);
  assert.equal(body.validation.ok, false);
  assert.ok(body.validation.issues.some((i) => i.kind === 'dangling-reference'));
});

test('IT-ATS309-010: malformed JSON and unknown ops are coded 400s', async () => {
  const [s1, b1] = await api('/api/impact/validate', { method: 'POST', body: '{not json' });
  assert.equal(s1, 400);
  assert.equal(b1.error, 'INVALID_REQUEST_BODY');
  const [s2, b2] = await api('/api/impact/validate', { method: 'POST', body: { changes: [{ op: 'teleport' }] } });
  assert.equal(s2, 400);
  assert.equal(b2.error, 'IMPACT_UNKNOWN_OP');
  const [s3, b3] = await api('/api/impact/validate', { method: 'POST', body: {} });
  assert.equal(s3, 400);
  assert.equal(b3.error, 'IMPACT_CHANGES_REQUIRED');
});

test('IT-ATS309-011: wrong methods are 405, unknown subpaths 404, foreign paths fall through', async () => {
  const [s1, b1] = await api('/api/impact', { method: 'POST', body: {} });
  assert.equal(s1, 405);
  assert.equal(b1.error, 'METHOD_NOT_ALLOWED');
  const [s2, b2] = await api('/api/impact/teleport', { method: 'POST', body: {} });
  assert.equal(s2, 404);
  assert.equal(b2.error, 'NOT_FOUND');
  const [s3, b3] = await api('/api/other');
  assert.equal(s3, 404);
  assert.equal(b3.error, 'FALLTHROUGH', 'the handler returned false and the fallback answered');
});

test('IT-ATS309-012: an internal failure is redacted -- no message, no absolute path', async () => {
  // A handler whose root vanished: buildGraph still builds (missing files
  // are facts), so force the internal path with a store that throws.
  const bad = createImpactHandler({
    store: { get runs() { throw new Error(`boom at ${fixture}`); } },
    root: fixture,
  });
  const req = { url: '/api/impact?requirement=FR-001', method: 'GET', headers: {} };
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
  assert.equal(JSON.parse(payload).error, 'IMPACT_INTERNAL_ERROR');
  assert.ok(!payload.includes(fixture), 'the absolute path never leaks');
  assert.ok(!payload.includes('boom'), 'the internal message never leaks');
});

test('IT-ATS309-013: the mini bridge shuts down', async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(fixture, { recursive: true, force: true });
});