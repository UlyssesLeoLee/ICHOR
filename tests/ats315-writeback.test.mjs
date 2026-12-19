/**
 * ATS-315 -- the CONTROLLED STEP WRITE-BACK: the unit tests.
 *
 * The acceptance facts under test (docs/59):
 *   * only whitelisted steps may be written back (structured refusals);
 *   * comments / unknown code / blank lines / line endings are preserved
 *     VERBATIM outside the declared ranges (round-trip proof);
 *   * the four verification gates each refuse on their own;
 *   * the proposal is pure: diff in, diff out, no disk.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  WRITEBACK_VERSION, WRITEBACK_OP, WRITEBACK_ERROR,
  renderStaticValue, renderStepLine, findComments, roundTrip,
  applyStepPatches, verifyWriteback, proposeWriteback,
} from '../server/edit/writeback.mjs';
import { analyseSource } from '../server/edit/ast-subset.mjs';

/** A fixture with every byte class the fidelity promise covers. */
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

/** The anchor of a step by API (the detector's own coordinates). */
function anchorOf(source, api, nth = 0) {
  const hits = analyseSource(source).steps.filter((s) => s.api === api);
  const s = hits[nth];
  assert.ok(s, `no step ${api} in the fixture`);
  return { line: s.line, column: s.column, api };
}

function anchorOfChain(source, chain) {
  const s = analyseSource(source).steps.find((x) => x.chain === chain);
  assert.ok(s, `no step ${chain}`);
  return { line: s.line, column: s.column };
}

/** Asserts fn throws the coded error, and returns it for detail checks. */
function expectCode(fn, code) {
  try { fn(); } catch (e) {
    assert.equal(e.code ?? e.message, code);
    return e;
  }
  assert.fail(`expected ${code}, nothing was thrown`);
}

/* ------------------------------------------------------------------ */
/* The vocabulary and the renderer                                      */
/* ------------------------------------------------------------------ */

test('UT-ATS315-001: the op vocabulary is closed and the version is declared', () => {
  assert.deepEqual(Object.values(WRITEBACK_OP).sort(), ['insert', 'move', 'remove', 'update']);
  assert.equal(WRITEBACK_VERSION, 1);
  assert.ok(Object.values(WRITEBACK_ERROR).includes('STEP_NOT_CONTROLLED'));
});

test('UT-ATS315-002: static JSON values render to text the detector accepts', () => {
  assert.equal(renderStaticValue('/home'), '"/home"');
  assert.equal(renderStaticValue(5000), '5000');
  assert.equal(renderStaticValue(true), 'true');
  assert.equal(renderStaticValue(null), 'null');
  assert.equal(renderStaticValue(['a', 'b']), '["a","b"]');
  assert.equal(renderStaticValue({ timeout: 5000 }), '{"timeout":5000}');
});

test('UT-ATS315-003: non-static values are refused, not coerced', () => {
  expectCode(() => renderStaticValue(undefined), 'ARGUMENT_NOT_STATIC');
  expectCode(() => renderStaticValue(() => 1), 'ARGUMENT_NOT_STATIC');
  expectCode(() => renderStaticValue(NaN), 'ARGUMENT_NOT_STATIC');
  expectCode(() => renderStaticValue(Infinity), 'ARGUMENT_NOT_STATIC');
  expectCode(() => renderStaticValue({ timeout: undefined }), 'ARGUMENT_NOT_STATIC');
  const cycle = {};
  cycle.self = cycle;
  expectCode(() => renderStaticValue(cycle), 'ARGUMENT_NOT_STATIC');
  expectCode(() => renderStaticValue(new Date(0)), 'ARGUMENT_NOT_STATIC');
});

test('UT-ATS315-004: the comment scanner is string and template aware', () => {
  assert.equal(findComments("await page.goto('/a//b');").length, 0);
  assert.equal(findComments('await page.goto(`/a//b`);').length, 0);
  assert.equal(findComments("await page.goto('/a'); // nav").length, 1);
  assert.equal(findComments('await /*x*/ page.goto(\'/a\');').length, 1);
  assert.equal(findComments('const s = "// not a comment";').length, 0);
});

/* ------------------------------------------------------------------ */
/* update                                                               */
/* ------------------------------------------------------------------ */

test('UT-ATS315-010: update replaces only the argument range; the rest is verbatim', () => {
  const { after, applied, plan } = applyStepPatches(SRC, [
    { op: 'update', anchor: anchorOf(SRC, 'page.goto'), args: [{ index: 0, value: '/home' }] },
  ]);
  assert.ok(after.includes('page.goto("/home")'));
  assert.ok(after.includes('// nav'), 'the trailing comment on the updated line stays');
  assert.ok(after.includes('// header comment stays'));
  assert.ok(after.includes('/* keep this block comment */'));
  assert.ok(after.includes('await doUnknownThing(page);'));
  assert.ok(roundTrip(SRC, after, applied), 'the round trip reproduces the input');
  assert.equal(plan.removes, 0);
  assert.equal(plan.inserts, 0);
});

test('UT-ATS315-011: update can change a locator argument and an action argument together', () => {
  const { after } = applyStepPatches(SRC, [
    {
      op: 'update',
      anchor: anchorOf(SRC, 'locator.fill'),
      args: [{ index: 0, value: 'Alice' }],
      locatorArgs: [{ index: 0, value: '#user' }],
    },
  ]);
  assert.ok(after.includes('page.locator("#user").fill("Alice")'));
});

test('UT-ATS315-012: the expected side of an assertion is editable; the actual is NOT', () => {
  const { after } = applyStepPatches(SRC, [
    { op: 'update', anchor: anchorOf(SRC, 'expect.toHaveText'), args: [{ index: 1, value: 'hi' }] },
  ]);
  assert.ok(after.includes('.toHaveText("hi")'));
  expectCode(() => applyStepPatches(SRC, [
    { op: 'update', anchor: anchorOf(SRC, 'expect.toHaveText'), args: [{ index: 0, value: 'x' }] },
  ]), 'ARGUMENT_NOT_EDITABLE');
});

test('UT-ATS315-013: a slot the whitelist does not declare static is not editable', () => {
  const src = "await test.step('group', async () => { await page.goto('/a'); });";
  expectCode(() => applyStepPatches(src, [
    { op: 'update', anchor: anchorOf(src, 'test.step'), args: [{ index: 1, value: 'x' }] },
  ]), 'ARGUMENT_NOT_EDITABLE');
  // The TITLE (slot 0) is static and editable.
  const { after } = applyStepPatches(src, [
    { op: 'update', anchor: anchorOf(src, 'test.step'), args: [{ index: 0, value: 'renamed' }] },
  ]);
  assert.ok(after.includes('test.step("renamed"'));
});

test('UT-ATS315-014: a read-only step may not be updated -- the refusal carries the reason', () => {
  const e = expectCode(() => applyStepPatches(SRC, [
    { op: 'update', anchor: anchorOfChain(SRC, 'doUnknownThing'), args: [{ index: 0, value: 'x' }] },
  ]), 'STEP_NOT_CONTROLLED');
  assert.equal(e.details.reason, 'not-whitelisted');
  assert.equal(e.details.api, 'doUnknownThing');
});

test('UT-ATS315-015: a computed-argument step is read-only and may not be updated', () => {
  const src = 'await page.goto(url);';
  const e = expectCode(() => applyStepPatches(src, [
    { op: 'update', anchor: anchorOfChain(src, 'page.goto'), args: [{ index: 0, value: '/a' }] },
  ]), 'STEP_NOT_CONTROLLED');
  assert.equal(e.details.reason, 'argument-not-static');
});

test('UT-ATS315-016: an argument range holding a comment may not be replaced', () => {
  const src = "await page.goto('/a', { timeout: /*keep*/ 5000 });";
  expectCode(() => applyStepPatches(src, [
    { op: 'update', anchor: anchorOf(src, 'page.goto'), args: [{ index: 1, value: { timeout: 1 } }] },
  ]), 'UPDATE_WOULD_DROP_COMMENT');
});

test('UT-ATS315-017: anchors are exact -- missing, mismatched api, malformed', () => {
  expectCode(() => applyStepPatches(SRC, [
    { op: 'update', anchor: { line: 999, column: 0 }, args: [{ index: 0, value: 'x' }] },
  ]), 'STEP_ANCHOR_NOT_FOUND');
  expectCode(() => applyStepPatches(SRC, [
    { op: 'update', anchor: { ...anchorOf(SRC, 'page.goto'), api: 'locator.fill' }, args: [{ index: 0, value: 'x' }] },
  ]), 'STEP_API_MISMATCH');
  expectCode(() => applyStepPatches(SRC, [
    { op: 'update', anchor: { line: '4', column: 8 }, args: [{ index: 0, value: 'x' }] },
  ]), 'INVALID_PATCH_REQUEST');
});

test('UT-ATS315-018: unknown ops and empty/malformed patch lists are refused', () => {
  expectCode(() => applyStepPatches(SRC, [{ op: 'teleport', anchor: anchorOf(SRC, 'page.goto') }]), 'UNKNOWN_PATCH_OP');
  expectCode(() => applyStepPatches(SRC, []), 'INVALID_PATCH_REQUEST');
  expectCode(() => applyStepPatches(SRC, null), 'INVALID_PATCH_REQUEST');
  expectCode(() => applyStepPatches(SRC, [{ op: 'update', anchor: anchorOf(SRC, 'page.goto') }]), 'INVALID_PATCH_REQUEST');
});

test('UT-ATS315-019: an unlexable source is refused as such', () => {
  expectCode(() => applyStepPatches('const t = `unclosed;', [
    { op: 'update', anchor: { line: 1, column: 0 }, args: [] },
  ]), 'UNPARSEABLE_SOURCE');
});

/* ------------------------------------------------------------------ */
/* remove                                                               */
/* ------------------------------------------------------------------ */

test('UT-ATS315-020: remove deletes the isolated line; neighbours are verbatim', () => {
  const { after, applied, plan } = applyStepPatches(SRC, [
    { op: 'remove', anchor: anchorOf(SRC, 'locator.fill') },
  ]);
  assert.ok(!after.includes('.fill('));
  assert.ok(after.includes('/* keep this block comment */'));
  assert.ok(after.includes('await doUnknownThing(page);'));
  assert.ok(after.includes('\n\n'), 'the blank line stays');
  assert.equal(plan.removes, 1);
  assert.ok(roundTrip(SRC, after, applied));
});

test('UT-ATS315-021: a line with a trailing comment may not be removed', () => {
  expectCode(() => applyStepPatches(SRC, [
    { op: 'remove', anchor: anchorOf(SRC, 'page.goto') },
  ]), 'STATEMENT_NOT_ISOLATED');
});

test('UT-ATS315-022: a statement embedded in an expression may not be removed', () => {
  const src = "const r = await page.goto('/a');";
  expectCode(() => applyStepPatches(src, [
    { op: 'remove', anchor: anchorOf(src, 'page.goto') },
  ]), 'STATEMENT_NOT_ISOLATED');
  const two = "await page.goto('/a'); await page.reload();";
  expectCode(() => applyStepPatches(two, [
    { op: 'remove', anchor: anchorOf(two, 'page.goto') },
  ]), 'STATEMENT_NOT_ISOLATED');
});

test('UT-ATS315-023: a comment inside the statement may not be dropped by remove', () => {
  const src = "await /*keep*/ page.goto('/a');";
  expectCode(() => applyStepPatches(src, [
    { op: 'remove', anchor: anchorOf(src, 'page.goto') },
  ]), 'REMOVE_WOULD_DROP_COMMENT');
});

test('UT-ATS315-024: a group may not be removed (body-level analysis is out of scope)', () => {
  const src = "await test.step('g', async () => { await page.goto('/a'); });";
  expectCode(() => applyStepPatches(src, [
    { op: 'remove', anchor: anchorOf(src, 'test.step') },
  ]), 'STEP_KIND_NOT_REMOVABLE');
});

test('UT-ATS315-025: a read-only step may not be removed', () => {
  expectCode(() => applyStepPatches(SRC, [
    { op: 'remove', anchor: anchorOfChain(SRC, 'doUnknownThing') },
  ]), 'STEP_NOT_CONTROLLED');
});

/* ------------------------------------------------------------------ */
/* insert                                                               */
/* ------------------------------------------------------------------ */

test('UT-ATS315-030: insert adds a whitelisted line with the anchor indent and eol', () => {
  const { after, applied, plan } = applyStepPatches(SRC, [
    { op: 'insert', after: undefined, anchor: anchorOf(SRC, 'expect.toHaveText'), step: { api: 'page.reload' } },
  ]);
  assert.ok(after.includes("  await page.reload();\n"));
  assert.equal(plan.inserts, 1);
  assert.ok(roundTrip(SRC, after, applied));
  const a = analyseSource(after);
  assert.ok(a.steps.some((s) => s.api === 'page.reload' && s.editability === 'controlled'));
});

test('UT-ATS315-031: insert renders a locator action from a static spec', () => {
  const { after } = applyStepPatches(SRC, [
    {
      op: 'insert',
      anchor: anchorOf(SRC, 'locator.fill'),
      step: { api: 'locator.click', locator: { factory: 'getByRole', args: ['button', { name: 'OK' }] } },
    },
  ]);
  assert.ok(after.includes('page.getByRole("button", {"name":"OK"}).click();'));
});

test('UT-ATS315-032: insert refuses unknown APIs, non-static kinds and wrong arity', () => {
  const anchor = anchorOf(SRC, 'page.goto');
  expectCode(() => applyStepPatches(SRC, [{ op: 'insert', anchor, step: { api: 'page.setContent', args: ['x'] } }]), 'UNKNOWN_STEP_API');
  expectCode(() => applyStepPatches(SRC, [{ op: 'insert', anchor, step: { api: 'expect.toBe', args: [1] } }]), 'STEP_KIND_NOT_INSERTABLE');
  expectCode(() => applyStepPatches(SRC, [{ op: 'insert', anchor, step: { api: 'test.step', args: ['t'] } }]), 'STEP_KIND_NOT_INSERTABLE');
  expectCode(() => applyStepPatches(SRC, [{ op: 'insert', anchor, step: { api: 'page.goto' } }]), 'ARITY_NOT_SUPPORTED');
});

test('UT-ATS315-033: insert at EOF without a final newline adds one cleanly', () => {
  const src = "await page.goto('/a');";
  const { after, applied } = applyStepPatches(src, [
    { op: 'insert', anchor: anchorOf(src, 'page.goto'), step: { api: 'page.reload' } },
  ]);
  assert.equal(after, "await page.goto('/a');\nawait page.reload();");
  assert.ok(roundTrip(src, after, applied));
});

test('UT-ATS315-034: the rendered line is judged by the detector itself', () => {
  assert.equal(renderStepLine({ api: 'page.goBack' }), 'await page.goBack();');
  expectCode(() => renderStepLine({ api: 'locator.click' }), 'INVALID_PATCH_REQUEST');
});

/* ------------------------------------------------------------------ */
/* move                                                                 */
/* ------------------------------------------------------------------ */

test('UT-ATS315-040: move relocates the line verbatim; comments elsewhere stay put', () => {
  const { after, applied, plan } = applyStepPatches(SRC, [
    { op: 'move', anchor: anchorOf(SRC, 'locator.fill'), after: anchorOf(SRC, 'expect.toHaveText') },
  ]);
  const fillAt = after.indexOf('.fill(');
  const expectAt = after.indexOf('.toHaveText(');
  assert.ok(fillAt > expectAt, 'fill now runs after the assertion');
  assert.ok(after.includes('/* keep this block comment */'));
  assert.ok(after.includes('// nav'));
  assert.equal(plan.removes, 0);
  assert.equal(plan.inserts, 0);
  assert.ok(roundTrip(SRC, after, applied));
});

test('UT-ATS315-041: a move across nesting levels is refused', () => {
  const src = [
    "test('a', async ({ page }) => {",
    "  await page.goto('/a');",
    "  await test.step('g', async () => { await page.reload(); });",
    '});',
  ].join('\n');
  expectCode(() => applyStepPatches(src, [
    { op: 'move', anchor: anchorOf(src, 'page.reload'), after: anchorOf(src, 'page.goto') },
  ]), 'MOVE_NESTING_MISMATCH');
});

test('UT-ATS315-042: a read-only step may not be moved; nor after itself', () => {
  expectCode(() => applyStepPatches(SRC, [
    { op: 'move', anchor: anchorOfChain(SRC, 'doUnknownThing'), after: anchorOf(SRC, 'page.goto') },
  ]), 'STEP_NOT_CONTROLLED');
  expectCode(() => applyStepPatches(SRC, [
    { op: 'move', anchor: anchorOf(SRC, 'locator.fill'), after: anchorOf(SRC, 'locator.fill') },
  ]), 'INVALID_PATCH_REQUEST');
});

/* ------------------------------------------------------------------ */
/* fidelity: CRLF, tabs, mixed patches, conflicts                       */
/* ------------------------------------------------------------------ */

test('UT-ATS315-050: a CRLF file keeps its CRLF bytes through update/remove/insert', () => {
  const crlf = SRC.replace(/\n/g, '\r\n');
  const { after, applied } = applyStepPatches(crlf, [
    { op: 'update', anchor: anchorOf(crlf, 'page.goto'), args: [{ index: 0, value: '/home' }] },
    { op: 'remove', anchor: anchorOf(crlf, 'locator.fill') },
    { op: 'insert', anchor: anchorOf(crlf, 'expect.toHaveText'), step: { api: 'page.reload' } },
  ]);
  assert.ok(!after.replace(/\r\n/g, '').includes('\n'), 'no bare LF was introduced');
  assert.ok(after.includes('  await page.reload();\r\n'));
  assert.ok(after.includes('// header comment stays\r\n'));
  assert.ok(roundTrip(crlf, after, applied));
});

test('UT-ATS315-051: tab indentation is copied, not normalised', () => {
  const src = "test('t', async ({ page }) => {\n\tawait page.goto('/a');\n});\n";
  const { after } = applyStepPatches(src, [
    { op: 'insert', anchor: anchorOf(src, 'page.goto'), step: { api: 'page.reload' } },
  ]);
  assert.ok(after.includes('\tawait page.reload();\n'));
});

test('UT-ATS315-052: overlapping edits are a structured refusal, never a silent merge', () => {
  expectCode(() => applyStepPatches(SRC, [
    { op: 'update', anchor: anchorOf(SRC, 'locator.fill'), args: [{ index: 0, value: 'x' }] },
    { op: 'remove', anchor: anchorOf(SRC, 'locator.fill') },
  ]), 'PATCH_SPAN_CONFLICT');
});

test('UT-ATS315-053: two updates on different arguments of one step compose', () => {
  const src = "await page.goto('/a', { timeout: 5000 });";
  const { after, applied } = applyStepPatches(src, [
    { op: 'update', anchor: anchorOf(src, 'page.goto'), args: [{ index: 0, value: '/b' }] },
    { op: 'update', anchor: anchorOf(src, 'page.goto'), args: [{ index: 1, value: { timeout: 100 } }] },
  ]);
  assert.equal(after, 'await page.goto("/b", {"timeout":100});');
  assert.ok(roundTrip(src, after, applied));
});

/* ------------------------------------------------------------------ */
/* the verification gates                                               */
/* ------------------------------------------------------------------ */

test('UT-ATS315-060: a NEW Node parse failure is refused (SYNTAX_CHECK_FAILED)', () => {
  const before = "await page.goto('/a');\n";
  const after = "await page.goto('/a');\nconst = 5;";
  const applied = [{ origStart: before.length, origEnd: before.length, newStart: before.length, text: 'const = 5;', original: '' }];
  const plan = { controlledBefore: 1, removes: 0, inserts: 0, readOnly: [], containers: [] };
  expectCode(() => verifyWriteback({ before, after, applied, plan }), 'SYNTAX_CHECK_FAILED');
});

test('UT-ATS315-061: a TS-only source is honestly not-applicable for the Node check', () => {
  const src = "const x: number = 1;\nawait page.goto('/a');\n";
  const proposal = proposeWriteback({
    source: src,
    patches: [{ op: 'update', anchor: anchorOf(src, 'page.goto'), args: [{ index: 0, value: '/b' }] }],
  });
  assert.equal(proposal.checks.nodeCheck, 'not-applicable');
  assert.equal(proposal.checks.fidelity, 'pass');
});

test('UT-ATS315-062: a plain-JS rewrite reports nodeCheck pass', () => {
  const proposal = proposeWriteback({
    source: SRC,
    patches: [{ op: 'update', anchor: anchorOf(SRC, 'page.goto'), args: [{ index: 0, value: '/b' }] }],
  });
  assert.equal(proposal.checks.nodeCheck, 'pass');
});

test('UT-ATS315-063: an undeclared byte change fails the fidelity gate', () => {
  const { after, applied, plan } = applyStepPatches(SRC, [
    { op: 'update', anchor: anchorOf(SRC, 'page.goto'), args: [{ index: 0, value: '/home' }] },
  ]);
  const tampered = after.replace('// header comment stays\n', '');
  expectCode(() => verifyWriteback({ before: SRC, after: tampered, applied, plan }), 'FIDELITY_CHECK_FAILED');
});

test('UT-ATS315-064: losing a read-only step fails the anchor gate', () => {
  const before = "await login(page);\nawait page.goto('/a');\n";
  const dropped = 'await login(page);\n';
  const after = before.slice(dropped.length);
  const applied = [{ origStart: 0, origEnd: dropped.length, newStart: 0, text: '', original: dropped }];
  const plan = {
    controlledBefore: 1, removes: 0, inserts: 0,
    readOnly: [{ chain: 'login', reason: 'not-whitelisted' }], containers: [],
  };
  expectCode(() => verifyWriteback({ before, after, applied, plan }), 'ANCHOR_CHECK_FAILED');
});

test('UT-ATS315-065: changing a case title fails the anchor gate', () => {
  const before = "test('login flow', async ({ page }) => { await page.goto('/a'); });\n";
  const after = before.replace('login flow', 'other flow');
  const start = before.indexOf('login flow');
  const applied = [{ origStart: start, origEnd: start + 'login flow'.length, newStart: start, text: 'other flow', original: 'login flow' }];
  const plan = {
    controlledBefore: 1, removes: 0, inserts: 0, readOnly: [],
    containers: [{ kind: 'test', title: "'login flow'" }],
  };
  expectCode(() => verifyWriteback({ before, after, applied, plan }), 'ANCHOR_CHECK_FAILED');
});

test('UT-ATS315-066: unbalanced brackets fail the structure gate', () => {
  const before = "await page.goto('/a');\n";
  const after = "await page.goto('/a');\nfunction f() {\n";
  const applied = [{ origStart: before.length, origEnd: before.length, newStart: before.length, text: 'function f() {\n', original: '' }];
  const plan = { controlledBefore: 1, removes: 0, inserts: 0, readOnly: [], containers: [] };
  expectCode(() => verifyWriteback({ before, after, applied, plan }), 'STRUCTURE_CHECK_FAILED');
});

/* ------------------------------------------------------------------ */
/* the pure proposal                                                    */
/* ------------------------------------------------------------------ */

test('UT-ATS315-070: the proposal carries hashes, diff, checks and the applied summary', () => {
  const p = proposeWriteback({
    file: 'tests/a.spec.ts',
    source: SRC,
    patches: [
      { op: 'update', anchor: anchorOf(SRC, 'page.goto'), args: [{ index: 0, value: '/home' }] },
      { op: 'remove', anchor: anchorOf(SRC, 'locator.fill') },
      { op: 'insert', anchor: anchorOf(SRC, 'expect.toHaveText'), step: { api: 'page.reload' } },
    ],
  });
  assert.equal(p.file, 'tests/a.spec.ts');
  assert.match(p.baseHash, /^[0-9a-f]{64}$/);
  assert.match(p.afterHash, /^[0-9a-f]{64}$/);
  assert.notEqual(p.baseHash, p.afterHash);
  assert.equal(p.changed, true);
  assert.ok(p.diff.includes('-'));
  assert.ok(p.diff.includes('+'));
  assert.ok(p.diff.includes('@@'));
  assert.deepEqual(p.applied.map((a) => a.op), ['update', 'remove', 'insert']);
  assert.deepEqual(p.checks, { fidelity: 'pass', structure: 'pass', anchors: 'pass', nodeCheck: 'pass' });
  // The diff describes exactly the after text the hashes bind.
  assert.ok(p.after.includes('page.goto("/home")'));
  assert.ok(!p.after.includes('.fill('));
  assert.ok(p.after.includes('await page.reload();'));
});

test('UT-ATS315-071: a no-op move produces changed:false and an empty diff', () => {
  const src = "await page.goto('/a');\nawait page.reload();\n";
  const p = proposeWriteback({
    source: src,
    patches: [{ op: 'move', anchor: anchorOf(src, 'page.reload'), after: anchorOf(src, 'page.goto') }],
  });
  assert.equal(p.changed, false);
  assert.equal(p.diff, '');
  assert.equal(p.baseHash, p.afterHash);
});

test('UT-ATS315-072: every patch applies or the WHOLE proposal is refused', () => {
  expectCode(() => proposeWriteback({
    source: SRC,
    patches: [
      { op: 'update', anchor: anchorOf(SRC, 'page.goto'), args: [{ index: 0, value: '/home' }] },
      { op: 'remove', anchor: anchorOfChain(SRC, 'doUnknownThing') },
    ],
  }), 'STEP_NOT_CONTROLLED');
});