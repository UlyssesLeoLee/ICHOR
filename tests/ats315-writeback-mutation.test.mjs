/**
 * ATS-315 -- the MUTATION NEGATIVE CONTROL of the write-back.
 *
 * A test that passes proves nothing unless it can FAIL. Each mutation
 * breaks ONE guard of the write-back and asserts the broken behaviour
 * is exactly the lie the guard exists to prevent -- while the REAL
 * module refuses the same input.
 *
 *   M1  the whitelist gate is dropped      -> a read-only step is rewritten
 *   M2  the splice drops comments          -> comments are lost
 *   M3  the round-trip gate is bypassed    -> undeclared byte changes pass
 *   M4  propose writes directly            -> a write WITHOUT review
 *   M5  the token is not consumed          -> reuse is not refused by the gate
 *   M6  the expiry check is dropped        -> an expired token applies
 *   M7  the compile check is bypassed      -> a NEW syntax error passes
 *   M8  the anchor gate is bypassed        -> a lost read-only step passes
 *   M9  the control: the real module refuses every behaviour above
 *
 * HOW IT WORKS
 * ------------
 * The mutations are applied to a COPY of writeback.mjs in a temp
 * directory (the repository's source is never touched). The copy's two
 * relative imports are rewritten to the REAL core.mjs / ast-subset.mjs
 * file URLs, so only the write-back is mutated. The source is normalised
 * to LF before the anchor replacement (autocrlf checkouts are CRLF).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

import { freePort } from './helpers/free-port.mjs';
import * as clean from '../server/edit/writeback.mjs';
import { analyseSource } from '../server/edit/ast-subset.mjs';

const root = path.resolve(import.meta.dirname, '..');
const SRC_PATH = path.join(root, 'server', 'edit', 'writeback.mjs');
const CORE_URL = pathToFileURL(path.join(root, 'server', 'core.mjs')).href;
const SUBSET_URL = pathToFileURL(path.join(root, 'server', 'edit', 'ast-subset.mjs')).href;

const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

/** A copy of the write-back with ONE anchor replaced, imports rewired. */
async function mutated(from, to) {
  let text = fs.readFileSync(SRC_PATH, 'utf8').replace(/\r\n/g, '\n');
  if (!text.includes(from)) throw new Error(`the mutation anchor is not in the source: ${from}`);
  text = text.replace(from, to);
  text = text
    .replace("from '../core.mjs'", `from ${JSON.stringify(CORE_URL)}`)
    .replace("from './ast-subset.mjs'", `from ${JSON.stringify(SUBSET_URL)}`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats315-mut-'));
  const file = path.join(dir, 'writeback.mjs');
  fs.writeFileSync(file, text, 'utf8');
  const mod = await import(`${pathToFileURL(file).href}?v=${Date.now()}-${Math.random()}`);
  return { mod, dir };
}

const SRC = [
  '// keep this comment',
  "test('flow', async ({ page }) => {",
  "  await page.goto('/login');",
  "  await page.locator('#name').fill('Bob');",
  '  await doUnknownThing(page);',
  '});',
  '',
].join('\n');

function anchorOf(source, api) {
  const s = analyseSource(source).steps.find((x) => x.api === api);
  assert.ok(s, `no step ${api}`);
  return { line: s.line, column: s.column, api };
}

const updatePatch = (source) => ({
  op: 'update', anchor: anchorOf(source, 'page.goto'), args: [{ index: 0, value: '/home' }],
});

function expectCode(fn, code) {
  try { fn(); } catch (e) {
    assert.equal(e.code ?? e.message, code);
    return e;
  }
  assert.fail(`expected ${code}, nothing was thrown`);
}

/** A fixture + a real HTTP server mounting the given module's handler. */
async function serve(mod, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats315-mut-it-'));
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'tests', 'a.spec.ts'), SRC);
  const project = { id: 'p1', root: dir };
  const handler = mod.createWritebackHandler({ getProject: (id) => (id === 'p1' ? project : undefined), ...opts });
  const server = http.createServer(async (req, res) => {
    if (await handler(req, res)) return;
    res.writeHead(404); res.end('{}');
  });
  const port = await freePort();
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const file = path.join(dir, 'tests', 'a.spec.ts');
  return {
    dir, file, port,
    read: () => fs.readFileSync(file, 'utf8'),
    api: async (op, payload) => {
      const r = await fetch(`http://127.0.0.1:${port}/api/projects/p1/writeback/${op}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      return [r.status, await r.json()];
    },
    close: async () => {
      server.close();
      await new Promise((r) => setTimeout(r, 100));
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/* ------------------------------------------------------------------ */

test('M1: without the whitelist gate, a read-only step is rewritten', async () => {
  const { mod } = await mutated(
    '  if (step.editability !== STEP_EDITABILITY.CONTROLLED) {',
    '  if (false && step.editability !== STEP_EDITABILITY.CONTROLLED) {',
  );
  // A computed-argument step is READ-ONLY (argument-not-static) but its
  // argument spans exist -- so without the gate the splice goes through.
  const roSrc = 'await page.goto(url);\n';
  const patch = { op: 'update', anchor: anchorOf(roSrc, 'page.goto'), args: [{ index: 0, value: '/x' }] };
  const out = mod.applyStepPatches(roSrc, [patch]);
  assert.ok(out.after.includes('page.goto("/x")'), 'the mutation did not rewrite the read-only step');
  // The real module refuses it with the reason.
  const e = expectCode(() => clean.applyStepPatches(roSrc, [patch]), 'STEP_NOT_CONTROLLED');
  assert.equal(e.details.reason, 'argument-not-static');
});

test('M2: a splice that drops comments loses them -- and the real fidelity gate refuses the output', async () => {
  const { mod } = await mutated(
    '    out += source.slice(cursor, e.start);',
    "    out += source.slice(cursor, e.start).replace(/\\/\\/[^\\n]*/g, '');",
  );
  const bad = mod.applyStepPatches(SRC, [updatePatch(SRC)]);
  assert.ok(!bad.after.includes('// keep this comment'), 'the mutation did not lose the comment');
  const good = clean.applyStepPatches(SRC, [updatePatch(SRC)]);
  assert.ok(good.after.includes('// keep this comment'));
  // The real round-trip gate refuses the mutant's output.
  expectCode(() => clean.verifyWriteback({ before: SRC, after: bad.after, applied: bad.applied, plan: bad.plan }), 'FIDELITY_CHECK_FAILED');
});

test('M3: without the round-trip gate, an undeclared byte change passes', async () => {
  const { mod } = await mutated(
    '  if (!roundTrip(before, after, applied)) {',
    '  if (false && !roundTrip(before, after, applied)) {',
  );
  const tampered = SRC.replace('// keep this comment\n', '');
  const analysis = analyseSource(SRC);
  const plan = {
    controlledBefore: analysis.counts.controlled, removes: 0, inserts: 0,
    readOnly: analysis.steps.filter((s) => s.editability === 'read-only').map((s) => ({ chain: s.chain, reason: s.reason })),
    containers: analysis.containers.map((c) => ({ kind: c.kind, title: c.title })),
  };
  const input = { before: SRC, after: tampered, applied: [], plan };
  const out = mod.verifyWriteback(input);
  assert.equal(out.checks.fidelity, 'pass', 'the mutation did not bypass the fidelity gate');
  expectCode(() => clean.verifyWriteback(input), 'FIDELITY_CHECK_FAILED');
});

test('M4: a propose that writes directly changes the disk WITHOUT review', async () => {
  const { mod } = await mutated(
    "        const token = crypto.randomBytes(24).toString('hex');",
    "        writeSource(project, file, proposal.after, baseHash);\n        const token = crypto.randomBytes(24).toString('hex');",
  );
  const bad = await serve(mod);
  const [status] = await bad.api('propose', { file: 'tests/a.spec.ts', baseHash: sha(SRC), patches: [updatePatch(SRC)] });
  assert.equal(status, 200);
  assert.ok(bad.read().includes('page.goto("/home")'), 'the mutation did not write without review');
  await bad.close();

  const good = await serve(clean);
  const [gStatus] = await good.api('propose', { file: 'tests/a.spec.ts', baseHash: sha(SRC), patches: [updatePatch(SRC)] });
  assert.equal(gStatus, 200);
  assert.equal(good.read(), SRC, 'the real propose must be read-only');
  await good.close();
});

test('M5: without consume-before-write, token reuse is no longer refused by the review gate', async () => {
  const { mod } = await mutated(
    '      proposals.delete(token);\n      let current;',
    '      let current;',
  );
  const bad = await serve(mod);
  const [, prop] = await bad.api('propose', { file: 'tests/a.spec.ts', baseHash: sha(SRC), patches: [updatePatch(SRC)] });
  const [first] = await bad.api('confirm', { file: 'tests/a.spec.ts', token: prop.token });
  assert.equal(first, 200);
  const [second, secondBody] = await bad.api('confirm', { file: 'tests/a.spec.ts', token: prop.token });
  // The mutant no longer refuses at the REVIEW gate; only the stale-hash
  // check stops it (409 instead of 400 REVIEW_REQUIRED).
  assert.equal(second, 409, 'the mutation did not lose the review-gate refusal');
  assert.equal(secondBody.error, 'STALE_EDIT_CONFLICT');
  await bad.close();

  const good = await serve(clean);
  const [, gProp] = await good.api('propose', { file: 'tests/a.spec.ts', baseHash: sha(SRC), patches: [updatePatch(SRC)] });
  await good.api('confirm', { file: 'tests/a.spec.ts', token: gProp.token });
  const [gSecond, gBody] = await good.api('confirm', { file: 'tests/a.spec.ts', token: gProp.token });
  assert.equal(gSecond, 400);
  assert.equal(gBody.error, 'REVIEW_REQUIRED');
  await good.close();
});

test('M6: without the expiry check, an expired token applies', async () => {
  const { mod } = await mutated(
    'rec.expires <= Date.now() || rec.projectId !== project.id',
    'false || rec.projectId !== project.id',
  );
  const wait = () => new Promise((r) => setTimeout(r, 80));
  const bad = await serve(mod, { reviewTtlMs: 30 });
  const [, prop] = await bad.api('propose', { file: 'tests/a.spec.ts', baseHash: sha(SRC), patches: [updatePatch(SRC)] });
  await wait();
  const [status] = await bad.api('confirm', { file: 'tests/a.spec.ts', token: prop.token });
  assert.equal(status, 200, 'the mutation did not apply the expired token');
  assert.ok(bad.read().includes('page.goto("/home")'));
  await bad.close();

  const good = await serve(clean, { reviewTtlMs: 30 });
  const [, gProp] = await good.api('propose', { file: 'tests/a.spec.ts', baseHash: sha(SRC), patches: [updatePatch(SRC)] });
  await wait();
  const [gStatus, gBody] = await good.api('confirm', { file: 'tests/a.spec.ts', token: gProp.token });
  assert.equal(gStatus, 400);
  assert.equal(gBody.error, 'REVIEW_REQUIRED');
  assert.equal(good.read(), SRC);
  await good.close();
});

test('M7: without the compile gate, a NEW syntax error passes', async () => {
  const { mod } = await mutated(
    '  else if (!afterOk.ok && beforeOk.ok) {',
    '  else if (false && !afterOk.ok && beforeOk.ok) {',
  );
  const before = "await page.goto('/a');\n";
  const after = "await page.goto('/a');\nconst = 5;";
  const applied = [{ origStart: before.length, origEnd: before.length, newStart: before.length, text: 'const = 5;', original: '' }];
  const plan = { controlledBefore: 1, removes: 0, inserts: 0, readOnly: [], containers: [] };
  const out = mod.verifyWriteback({ before, after, applied, plan });
  assert.ok(out.checks, 'the mutation did not bypass the compile gate');
  expectCode(() => clean.verifyWriteback({ before, after, applied, plan }), 'SYNTAX_CHECK_FAILED');
});

test('M8: without the anchor gate, a lost read-only step passes', async () => {
  const anchorLine = '  if (readOnlyKey(analysisAfter.steps) !== readOnlyKey(plan.readOnly.map((s) => ({ ...s, editability: STEP_EDITABILITY.READ_ONLY })))) {';
  const { mod } = await mutated(anchorLine, `  if (false && readOnlyKey(analysisAfter.steps) !== readOnlyKey(plan.readOnly.map((s) => ({ ...s, editability: STEP_EDITABILITY.READ_ONLY })))) {`);
  const before = "await login(page);\nawait page.goto('/a');\n";
  const dropped = 'await login(page);\n';
  const after = before.slice(dropped.length);
  const applied = [{ origStart: 0, origEnd: dropped.length, newStart: 0, text: '', original: dropped }];
  const plan = {
    controlledBefore: 1, removes: 0, inserts: 0,
    readOnly: [{ chain: 'login', reason: 'not-whitelisted' }], containers: [],
  };
  const out = mod.verifyWriteback({ before, after, applied, plan });
  assert.ok(out.checks, 'the mutation did not bypass the anchor gate');
  expectCode(() => clean.verifyWriteback({ before, after, applied, plan }), 'ANCHOR_CHECK_FAILED');
});

test('M9: the control -- the real module refuses every mutated behaviour', async () => {
  // whitelist: a computed-argument (read-only) step may not be rewritten
  const roSrc = 'await page.goto(url);\n';
  expectCode(() => clean.applyStepPatches(roSrc, [
    { op: 'update', anchor: anchorOf(roSrc, 'page.goto'), args: [{ index: 0, value: '/x' }] },
  ]), 'STEP_NOT_CONTROLLED');
  // fidelity: the real splice keeps the comment and the round trip holds
  const good = clean.applyStepPatches(SRC, [updatePatch(SRC)]);
  assert.ok(good.after.includes('// keep this comment'));
  assert.ok(clean.roundTrip(SRC, good.after, good.applied));
  // review: propose is read-only, confirm without a token is refused
  const s = await serve(clean);
  const [, prop] = await s.api('propose', { file: 'tests/a.spec.ts', baseHash: sha(SRC), patches: [updatePatch(SRC)] });
  assert.equal(s.read(), SRC);
  const [noToken, noTokenBody] = await s.api('confirm', { file: 'tests/a.spec.ts' });
  assert.equal(noToken, 400);
  assert.equal(noTokenBody.error, 'REVIEW_REQUIRED');
  const [ok] = await s.api('confirm', { file: 'tests/a.spec.ts', token: prop.token });
  assert.equal(ok, 200);
  const [reuse, reuseBody] = await s.api('confirm', { file: 'tests/a.spec.ts', token: prop.token });
  assert.equal(reuse, 400);
  assert.equal(reuseBody.error, 'REVIEW_REQUIRED');
  await s.close();
});