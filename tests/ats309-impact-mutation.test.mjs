/**
 * ATS-309 -- the MUTATION NEGATIVE CONTROL of the impact analysis.
 *
 * A test that passes proves nothing unless it can FAIL. This file
 * MUTATES the impact module and asserts that the property's guard turns
 * RED: the mutant loses the property, the real module keeps it. If
 * somebody removes the property from the real source, the "real module
 * keeps it" assertion below fails -- the suite goes red.
 *
 *   M1  the review-required mark is removed        -> impacted tests unmarked
 *   M2  the validation skips dangling references   -> the dangling edge is silent
 *   M3  the impact propagation loses the script hop-> the impact set has no scripts
 *   M4  the validation skips duplicate edges       -> the duplicate is silent
 *   M5  the validation skips cycles                -> the cycle is silent
 *
 * The mutations are applied to a COPY in a temp directory (the relative
 * imports are rewritten to the real modules' absolute URLs), so the
 * repository's own source is never touched.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { buildGraph } from '../server/traceability/builder.mjs';
import { indexGraph } from '../server/traceability/query.mjs';
import { EDGE_TYPE } from '../server/traceability/model.mjs';
import * as real from '../server/traceability/impact.mjs';
import { makeFixture, contentChange } from '../tools/ats309-probes/fixture.mjs';

const root = path.resolve(import.meta.dirname, '..');
const SRC = path.join(root, 'server', 'traceability', 'impact.mjs');
const TRACE_DIR = path.join(root, 'server', 'traceability');

const fixture = makeFixture();
const graph = buildGraph({ root: fixture });
const view = indexGraph(graph);

test.after(() => fs.rmSync(fixture, { recursive: true, force: true }));

/**
 * A copy of the impact module with `from` replaced by `to`. The relative
 * imports of the sibling modules are rewritten to absolute file URLs so
 * the copy loads the REAL model/builder/query -- only the mutated file
 * differs.
 */
async function mutated(from, to) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats309-mut-'));
  // Normalize CRLF -> LF: the committed blob is LF but an autocrlf checkout
  // materializes CRLF; anchors must match both without weakening assertions.
  let text = fs.readFileSync(SRC, 'utf8').replace(/\r\n/g, '\n');
  if (!text.includes(from)) throw new Error(`the mutation anchor is not in the source: ${from}`);
  text = text.replace(from, to);
  for (const sibling of ['model.mjs', 'builder.mjs', 'query.mjs']) {
    text = text.split(`'./${sibling}'`).join(JSON.stringify(pathToFileURL(path.join(TRACE_DIR, sibling)).href));
  }
  const file = path.join(dir, 'impact.mjs');
  fs.writeFileSync(file, text, 'utf8');
  const mod = await import(`${pathToFileURL(file).href}?v=${Date.now()}-${Math.random()}`);
  return { mod, dir };
}

test('M1: removing the review-required mark leaves the impacted tests unmarked -- the guard goes red', async () => {
  const { mod, dir } = await mutated(
    'reviewStatus: REVIEW_STATUS.REVIEW_REQUIRED,',
    "reviewStatus: 'ok',",
  );
  const mutant = mod.assessImpact(indexGraph(graph), { requirement: 'FR-001' });
  assert.ok(mutant.testcases.length > 0, 'the mutant still finds the tests');
  assert.ok(mutant.testcases.every((t) => t.reviewStatus !== 'review-required'), 'the mutation removed the mark');
  // The REAL module marks every impacted test -- this is the assertion
  // that turns red if the mark is ever removed from the real source.
  const actual = real.assessImpact(view, { requirement: 'FR-001' });
  assert.ok(actual.testcases.every((t) => t.reviewStatus === 'review-required'), 'the real module marks them');
  assert.equal(actual.summary.reviewRequired, actual.testcases.length);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('M2: skipping the dangling-reference check silences the removal defect -- the guard goes red', async () => {
  const { mod, dir } = await mutated(
    'if (!nodes.has(e.from) || !nodes.has(e.to)) {',
    'if (false && (!nodes.has(e.from) || !nodes.has(e.to))) {',
  );
  const changes = [{ op: 'remove-node', kind: 'testcase', key: 'UT-IMP-002' }];
  const mutantAfter = mod.applyChanges(graph, changes);
  const mutant = mod.validateIncrement(graph, mutantAfter);
  assert.ok(!mutant.issues.some((i) => i.kind === 'dangling-reference'), 'the mutation silences the dangling edge');
  // The REAL validation reports it.
  const actual = real.validateIncrement(graph, real.applyChanges(graph, changes));
  assert.ok(actual.issues.some((i) => i.kind === 'dangling-reference'), 'the real validation reports it');
  assert.equal(actual.ok, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('M3: breaking the propagation at the script hop empties the script set -- the guard goes red', async () => {
  const { mod, dir } = await mutated(
    'const impl = (view.out.get(c.uid) ?? []).filter((e) => e.type === EDGE_TYPE.IMPLEMENTS);',
    'const impl = [];',
  );
  const mutant = mod.assessImpact(indexGraph(graph), { requirement: 'FR-001' });
  assert.equal(mutant.scripts.length, 0, 'the mutation breaks the chain');
  // The REAL walk reaches the script.
  const actual = real.assessImpact(view, { requirement: 'FR-001' });
  assert.ok(actual.scripts.some((s) => s.file === 'tests/imp.test.mjs'), 'the real walk reaches the script');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('M4: skipping the duplicate-edge check silences the duplication -- the guard goes red', async () => {
  const { mod, dir } = await mutated(
    'if (group.length > 1) {',
    'if (group.length > 999) {',
  );
  const e = graph.edges.find((x) => x.type === EDGE_TYPE.COVERS);
  const from = graph.nodes.find((n) => n.uid === e.from);
  const to = graph.nodes.find((n) => n.uid === e.to);
  const changes = [{
    op: 'add-edge', from: { kind: from.kind, key: from.key }, to: { kind: to.kind, key: to.key }, type: e.type,
  }];
  const mutant = mod.validateIncrement(graph, mod.applyChanges(graph, changes));
  assert.ok(!mutant.issues.some((i) => i.kind === 'duplicate-edge'), 'the mutation silences the duplicate');
  const actual = real.validateIncrement(graph, real.applyChanges(graph, changes));
  assert.ok(actual.issues.some((i) => i.kind === 'duplicate-edge'), 'the real validation reports it');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('M5: skipping the cycle check silences the loop -- the guard goes red', async () => {
  const { mod, dir } = await mutated(
    'const cycles = findCycles(nodes, edges);',
    'const cycles = [];',
  );
  const changes = [{
    op: 'add-edge', from: { kind: 'testcase', key: 'UT-IMP-001' }, to: { kind: 'requirement', key: 'FR-001' }, type: EDGE_TYPE.COVERS,
  }];
  const mutant = mod.validateIncrement(graph, mod.applyChanges(graph, changes));
  assert.ok(!mutant.issues.some((i) => i.kind === 'cycle'), 'the mutation silences the cycle');
  const actual = real.validateIncrement(graph, real.applyChanges(graph, changes));
  assert.ok(actual.issues.some((i) => i.kind === 'cycle'), 'the real validation reports it');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('M6: blinding the content-change detection is caught by the change-set guard', async () => {
  const { mod, dir } = await mutated(
    `  const contentChanged = hash !== undefined && hash !== null
    ? hash !== an.contentHash
    : bn.contentHash !== an.contentHash;`,
    '  const contentChanged = false;',
  );
  const after = real.applyChanges(graph, [contentChange()]);
  const mutant = mod.assessChanges({ before: graph, after, requirement: 'FR-001' });
  assert.equal(mutant.changed, false, 'the mutation blinds the content-change detection');
  const actual = real.assessChanges({ before: graph, after, requirement: 'FR-001' });
  assert.equal(actual.changed, true);
  assert.equal(actual.reason, 'content-changed');
  assert.equal(actual.summary.reviewRequired, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});