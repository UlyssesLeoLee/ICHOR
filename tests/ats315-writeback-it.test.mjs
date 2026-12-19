/**
 * ATS-315 -- the write-back INTEGRATION tests: the module-level handler
 * mounted on a REAL HTTP server, driven over fetch.
 *
 * server/index.mjs is NOT modified by this ticket (lane discipline); the
 * integrator mounts the handler after the session-token gate. These
 * tests therefore prove the FULL module chain over real HTTP:
 *
 *   patch -> diff -> review (token) -> confirm -> atomic apply
 *
 * and every refusal path: no token, fake token, reused token, expired
 * token, wrong file, wrong project, stale baseHash, external edit
 * between propose and confirm, non-whitelisted target, path rules.
 *
 * The propose endpoint is proven READ-ONLY by a whole-tree digest.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';

import { freePort } from './helpers/free-port.mjs';
import { createWritebackHandler } from '../server/edit/writeback.mjs';
import { analyseSource } from '../server/edit/ast-subset.mjs';

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'ats315-it-'));
const FIXTURE = path.join(WORK, 'project-a');
const FIXTURE2 = path.join(WORK, 'project-b');

const SRC = [
  "import { test, expect } from '@playwright/test';",
  '// header comment stays',
  "test('login flow', async ({ page }) => {",
  "  await page.goto('/login'); // nav",
  '',
  '  /* keep this block comment */',
  "  await page.locator('#name').fill('Bob');",
  "  await expect(page.locator('#greeting')).toHaveText('hello');",
  '  await doUnknownThing(page);',
  '});',
  '',
].join('\n');

function writeFixture(root) {
  fs.mkdirSync(path.join(root, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"fixture"}');
  fs.writeFileSync(path.join(root, 'tests', 'a.spec.ts'), SRC);
  fs.writeFileSync(path.join(root, 'tests', 'b.spec.ts'), "await page.goto('/b');\n");
}
writeFixture(FIXTURE);
writeFixture(FIXTURE2);

const projects = [
  { id: 'p1', root: FIXTURE },
  { id: 'p2', root: FIXTURE2 },
];
const getProject = (id) => projects.find((p) => p.id === id);

const port = await freePort();
const handler = createWritebackHandler({ getProject });
const server = http.createServer(async (req, res) => {
  if (await handler(req, res)) return;
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end('{"error":"NOT_FOUND"}');
});

// A second server whose proposals expire almost immediately (the expiry
// refusal must be measured, not assumed).
const ttlPort = await freePort();
const ttlHandler = createWritebackHandler({ getProject, reviewTtlMs: 30 });
const ttlServer = http.createServer(async (req, res) => {
  if (await ttlHandler(req, res)) return;
  res.writeHead(404); res.end('{}');
});

const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const fileA = path.join(FIXTURE, 'tests', 'a.spec.ts');
const readA = () => fs.readFileSync(fileA, 'utf8');

function anchorOf(api) {
  const s = analyseSource(readA()).steps.find((x) => x.api === api);
  assert.ok(s, `no step ${api}`);
  return { line: s.line, column: s.column, api };
}

async function api(endpoint, method = 'POST', payload, at = port) {
  const r = await fetch(`http://127.0.0.1:${at}${endpoint}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  return [r.status, await r.json()];
}

/** The whole-tree digest: the proof a read-only endpoint wrote nothing. */
function treeDigest() {
  const files = [];
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(dir, e.name), child);
      else files.push(child);
    }
  };
  walk(WORK, '');
  files.sort();
  const h = crypto.createHash('sha256');
  for (const rel of files) {
    h.update(rel); h.update('\0');
    h.update(fs.readFileSync(path.join(WORK, rel))); h.update('\0');
  }
  return h.digest('hex');
}

const updatePatch = () => ({
  op: 'update', anchor: anchorOf('page.goto'), args: [{ index: 0, value: '/home' }],
});

test('IT-ATS315-000: start the module-level HTTP servers', async () => {
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  await new Promise((r) => ttlServer.listen(ttlPort, '127.0.0.1', r));
});

test('IT-ATS315-001: propose answers diff + token and touches NO byte of the tree', async () => {
  const before = treeDigest();
  const [status, body] = await api('/api/projects/p1/writeback/propose', 'POST', {
    file: 'tests/a.spec.ts', baseHash: sha(SRC), patches: [updatePatch()],
  });
  assert.equal(status, 200, JSON.stringify(body));
  assert.match(body.token, /^[0-9a-f]{48}$/);
  assert.equal(body.changed, true);
  assert.ok(body.diff.includes('-'));
  assert.ok(body.diff.includes('+'));
  assert.equal(body.baseHash, sha(SRC));
  assert.match(body.afterHash, /^[0-9a-f]{64}$/);
  assert.deepEqual(body.checks, { fidelity: 'pass', structure: 'pass', anchors: 'pass', nodeCheck: 'pass' });
  assert.ok(body.expiresAt);
  assert.equal(treeDigest(), before, 'propose must be read-only');
});

test('IT-ATS315-002: confirm WITHOUT a token is refused and the file is unchanged', async () => {
  const [status, body] = await api('/api/projects/p1/writeback/confirm', 'POST', { file: 'tests/a.spec.ts' });
  assert.equal(status, 400);
  assert.equal(body.error, 'REVIEW_REQUIRED');
  assert.equal(readA(), SRC);
});

test('IT-ATS315-003: a fabricated token is refused', async () => {
  const [status, body] = await api('/api/projects/p1/writeback/confirm', 'POST', {
    file: 'tests/a.spec.ts', token: 'f'.repeat(48),
  });
  assert.equal(status, 400);
  assert.equal(body.error, 'REVIEW_REQUIRED');
  assert.equal(readA(), SRC);
});

test('IT-ATS315-004: the full chain -- propose, confirm, the reviewed bytes land', async () => {
  const [, prop] = await api('/api/projects/p1/writeback/propose', 'POST', {
    file: 'tests/a.spec.ts', baseHash: sha(SRC), patches: [updatePatch()],
  });
  const [status, body] = await api('/api/projects/p1/writeback/confirm', 'POST', {
    file: 'tests/a.spec.ts', token: prop.token,
  });
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.changed, true);
  assert.equal(body.hash, prop.afterHash, 'the written bytes are the reviewed bytes');
  const written = readA();
  assert.ok(written.includes('page.goto("/home")'));
  assert.ok(written.includes('// header comment stays'));
  assert.ok(written.includes('/* keep this block comment */'));
  assert.ok(written.includes('// nav'));
  assert.ok(written.includes('await doUnknownThing(page);'));
  assert.ok(written.includes('\n\n'));
  assert.equal(sha(written), prop.afterHash);
});

test('IT-ATS315-005: the token is single-use -- the second confirm is refused', async () => {
  const base = readA();
  const [, prop] = await api('/api/projects/p1/writeback/propose', 'POST', {
    file: 'tests/a.spec.ts', baseHash: sha(base),
    patches: [{ op: 'update', anchor: anchorOf('page.goto'), args: [{ index: 0, value: '/x' }] }],
  });
  const [ok] = await api('/api/projects/p1/writeback/confirm', 'POST', { file: 'tests/a.spec.ts', token: prop.token });
  assert.equal(ok, 200);
  const [status, body] = await api('/api/projects/p1/writeback/confirm', 'POST', { file: 'tests/a.spec.ts', token: prop.token });
  assert.equal(status, 400);
  assert.equal(body.error, 'REVIEW_REQUIRED');
});

test('IT-ATS315-006: the token is bound to the FILE -- another file is refused, the token survives', async () => {
  const base = readA();
  const [, prop] = await api('/api/projects/p1/writeback/propose', 'POST', {
    file: 'tests/a.spec.ts', baseHash: sha(base),
    patches: [{ op: 'update', anchor: anchorOf('page.goto'), args: [{ index: 0, value: '/y' }] }],
  });
  const [bad, badBody] = await api('/api/projects/p1/writeback/confirm', 'POST', { file: 'tests/b.spec.ts', token: prop.token });
  assert.equal(bad, 400);
  assert.equal(badBody.error, 'REVIEW_REQUIRED');
  // The refused attempt did NOT consume the token.
  const [ok] = await api('/api/projects/p1/writeback/confirm', 'POST', { file: 'tests/a.spec.ts', token: prop.token });
  assert.equal(ok, 200);
});

test('IT-ATS315-007: the token is bound to the PROJECT -- another project is refused', async () => {
  const base = readA();
  const [, prop] = await api('/api/projects/p1/writeback/propose', 'POST', {
    file: 'tests/a.spec.ts', baseHash: sha(base),
    patches: [{ op: 'update', anchor: anchorOf('page.goto'), args: [{ index: 0, value: '/z' }] }],
  });
  const [bad, badBody] = await api('/api/projects/p2/writeback/confirm', 'POST', { file: 'tests/a.spec.ts', token: prop.token });
  assert.equal(bad, 400);
  assert.equal(badBody.error, 'REVIEW_REQUIRED');
  const [ok] = await api('/api/projects/p1/writeback/confirm', 'POST', { file: 'tests/a.spec.ts', token: prop.token });
  assert.equal(ok, 200);
});

test('IT-ATS315-008: an EXPIRED token is refused and nothing is written', async () => {
  const base = readA();
  const [, prop] = await api('/api/projects/p1/writeback/propose', 'POST', {
    file: 'tests/a.spec.ts', baseHash: sha(base),
    patches: [{ op: 'update', anchor: anchorOf('page.goto'), args: [{ index: 0, value: '/late' }] }],
  }, ttlPort);
  assert.equal(prop.token?.length, 48);
  await new Promise((r) => setTimeout(r, 80));
  const [status, body] = await api('/api/projects/p1/writeback/confirm', 'POST', { file: 'tests/a.spec.ts', token: prop.token }, ttlPort);
  assert.equal(status, 400);
  assert.equal(body.error, 'REVIEW_REQUIRED');
  assert.equal(readA(), base);
});

test('IT-ATS315-009: a stale baseHash at propose is 409 with the recovery serverHash', async () => {
  const [status, body] = await api('/api/projects/p1/writeback/propose', 'POST', {
    file: 'tests/a.spec.ts', baseHash: 'deadbeef', patches: [updatePatch()],
  });
  assert.equal(status, 409);
  assert.equal(body.error, 'STALE_EDIT_CONFLICT');
  assert.equal(body.serverHash, sha(readA()));
  assert.equal(body.file, 'tests/a.spec.ts');
});

test('IT-ATS315-010: an external edit between propose and confirm is 409; the token is spent', async () => {
  const base = readA();
  const [, prop] = await api('/api/projects/p1/writeback/propose', 'POST', {
    file: 'tests/a.spec.ts', baseHash: sha(base),
    patches: [{ op: 'update', anchor: anchorOf('page.goto'), args: [{ index: 0, value: '/w' }] }],
  });
  const external = base.replace('// header comment stays', '// edited outside');
  fs.writeFileSync(fileA, external);
  const [status, body] = await api('/api/projects/p1/writeback/confirm', 'POST', { file: 'tests/a.spec.ts', token: prop.token });
  assert.equal(status, 409);
  assert.equal(body.error, 'STALE_EDIT_CONFLICT');
  assert.equal(body.serverHash, sha(external));
  assert.equal(readA(), external, 'the external edit was not overwritten');
  // The token was consumed BEFORE the write: recovery needs a FRESH proposal.
  const [again, againBody] = await api('/api/projects/p1/writeback/confirm', 'POST', { file: 'tests/a.spec.ts', token: prop.token });
  assert.equal(again, 400);
  assert.equal(againBody.error, 'REVIEW_REQUIRED');
  // Restore the fixture for the following tests.
  fs.writeFileSync(fileA, base);
});

test('IT-ATS315-011: a non-whitelisted target is a structured 400, not a silent skip', async () => {
  const base = readA();
  const unknown = analyseSource(base).steps.find((s) => s.chain === 'doUnknownThing');
  const [status, body] = await api('/api/projects/p1/writeback/propose', 'POST', {
    file: 'tests/a.spec.ts', baseHash: sha(base),
    patches: [{ op: 'update', anchor: { line: unknown.line, column: unknown.column }, args: [{ index: 0, value: 'x' }] }],
  });
  assert.equal(status, 400);
  assert.equal(body.error, 'STEP_NOT_CONTROLLED');
  assert.equal(body.details.reason, 'not-whitelisted');
  assert.equal(readA(), base);
});

test('IT-ATS315-012: the path rules are the source endpoint rules', async () => {
  const [status, body] = await api('/api/projects/p1/writeback/propose', 'POST', {
    file: 'package.json', baseHash: 'x', patches: [updatePatch()],
  });
  assert.equal(status, 400);
  assert.equal(body.error, 'INVALID_SOURCE_FILE');
  const [outside] = await api('/api/projects/p1/writeback/propose', 'POST', {
    file: '../escape.spec.ts', baseHash: 'x', patches: [updatePatch()],
  });
  assert.equal(outside, 400);
});

test('IT-ATS315-013: wrong method is 405; unrelated paths fall through (return false)', async () => {
  const [m] = await api('/api/projects/p1/writeback/propose', 'GET');
  assert.equal(m, 405);
  const [other, otherBody] = await api('/api/projects/p1/source', 'GET');
  assert.equal(other, 404, 'the handler must not swallow other routes');
  assert.equal(otherBody.error, 'NOT_FOUND');
  const [noProject] = await api('/api/projects/nope/writeback/propose', 'POST', {});
  assert.equal(noProject, 404);
});

test('IT-ATS315-014: remove + insert + move over HTTP keep comments and unknown code', async () => {
  const base = readA();
  const fill = analyseSource(base).steps.find((s) => s.api === 'locator.fill');
  const expectStep = analyseSource(base).steps.find((s) => s.api === 'expect.toHaveText');
  const [, prop] = await api('/api/projects/p1/writeback/propose', 'POST', {
    file: 'tests/a.spec.ts', baseHash: sha(base),
    patches: [
      { op: 'remove', anchor: { line: fill.line, column: fill.column, api: fill.api } },
      { op: 'insert', anchor: { line: expectStep.line, column: expectStep.column }, step: { api: 'page.reload' } },
    ],
  });
  const [status] = await api('/api/projects/p1/writeback/confirm', 'POST', { file: 'tests/a.spec.ts', token: prop.token });
  assert.equal(status, 200);
  const written = readA();
  assert.ok(!written.includes('.fill('));
  assert.ok(written.includes('  await page.reload();\n'));
  assert.ok(written.includes('// header comment stays'));
  assert.ok(written.includes('/* keep this block comment */'));
  assert.ok(written.includes('await doUnknownThing(page);'));
});

test('IT-ATS315-015: cleanup -- stop the servers and remove the fixture', async () => {
  server.close();
  ttlServer.close();
  await new Promise((r) => setTimeout(r, 200));
  fs.rmSync(WORK, { recursive: true, force: true });
});