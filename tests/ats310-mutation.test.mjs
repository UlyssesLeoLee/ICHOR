/**
 * ATS-310 -- the MUTATION NEGATIVE CONTROL of the lineage transform.
 *
 * A test that passes proves nothing unless it can FAIL. This file MUTATES
 * the transform module and asserts the property's guard turns RED: the
 * mutant loses the property, the real module keeps it.
 *
 *   M1  the isolation detection is blinded      -> the isolated requirement is silent
 *   M2  the status filter is short-circuited    -> foreign statuses leak through
 *   M3  the selection detail drops the evidence -> the side panel has no Evidence
 *   M4  the requirement->case edge is cut       -> the lineage is broken
 *
 * The mutations are applied to a COPY in a temp directory; the module is
 * zero-dependency, so no import rewriting is needed. The source is read
 * with CRLF -> LF normalization (autocrlf checkout vs LF blob -- the
 * wave-1 lesson), without weakening any assertion.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import * as real from '../apps/studio/app/components/lineage-graph.mjs';

const root = path.resolve(import.meta.dirname, '..');
const SRC = path.join(root, 'apps', 'studio', 'app', 'components', 'lineage-graph.mjs');

const traceA = {
  found: true, requirement: 'FR-A', requirementUid: 'trc_req_a', coverage: 'verified', complete: false,
  chain: [{ kind: 'testcase', nodes: [{ uid: 'trc_case_1', key: 'UT-A-001' }] }],
  cases: [
    { testcase: 'UT-A-001', level: 'UT', declaredStatus: 'PASS', present: true,
      evidence: [{ uid: 'trc_ev_1', file: 'docs/evidence/x.log', sha256: 'abcdef', subKind: 'transcript' }] },
  ],
};
const traceB = {
  found: true, requirement: 'FR-B', requirementUid: 'trc_req_b', coverage: 'uncovered', complete: false,
  chain: [{ kind: 'testcase', nodes: [] }], cases: [],
};
const lineage = real.buildLineage([traceA, traceB]);

async function mutated(from, to) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats310-mut-'));
  // Normalize CRLF -> LF: the committed blob is LF but an autocrlf checkout
  // materializes CRLF; anchors must match both without weakening assertions.
  let text = fs.readFileSync(SRC, 'utf8').replace(/\r\n/g, '\n');
  if (!text.includes(from)) throw new Error(`the mutation anchor is not in the source: ${from}`);
  text = text.replace(from, to);
  const file = path.join(dir, 'lineage-graph.mjs');
  fs.writeFileSync(file, text, 'utf8');
  const mod = await import(`${pathToFileURL(file).href}?v=${Date.now()}-${Math.random()}`);
  return { mod, dir };
}

test('M1: blinding the isolation detection silences the isolated requirement -- the guard goes red', async () => {
  const { mod, dir } = await mutated(
    'return lineage.nodes.filter((n) => !linked.has(n.id));',
    'return [];',
  );
  assert.deepEqual(mod.isolatedNodes(mod.buildLineage([traceA, traceB])), [], 'the mutation reports nothing');
  // The REAL transform names FR-B -- the assertion that goes red if the
  // detection is ever removed from the real source.
  assert.deepEqual(real.isolatedNodes(lineage).map((n) => n.key), ['FR-B']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('M2: short-circuiting the status filter lets foreign statuses leak -- the guard goes red', async () => {
  const { mod, dir } = await mutated(
    "const statusOk = status === 'all' || n.status === status;",
    'const statusOk = true;',
  );
  const mutant = mod.applyFilters(mod.buildLineage([traceA, traceB]), { status: 'PASS' });
  assert.ok(mutant.nodes.length > 1, 'the mutation keeps every status');
  // The REAL filter keeps only the PASS case.
  const actual = real.applyFilters(lineage, { status: 'PASS' });
  assert.deepEqual(actual.nodes.map((n) => n.key), ['UT-A-001']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('M3: dropping the evidence from the selection detail empties the side panel -- the guard goes red', async () => {
  const { mod, dir } = await mutated(
    "evidence: (c.evidence ?? []).map((ev) => ({ file: ev.file, sha256: ev.sha256 ?? null, subKind: ev.subKind ?? 'artifact' })),",
    'evidence: [],',
  );
  const mutant = mod.selectionDetail(mod.buildLineage([traceA, traceB]), 'FR-A');
  assert.equal(mutant.evidenceCount, 0, 'the mutation drops the evidence');
  // The REAL detail names the evidence file.
  const actual = real.selectionDetail(lineage, 'FR-A');
  assert.equal(actual.evidenceCount, 1);
  assert.equal(actual.cases[0].evidence[0].file, 'docs/evidence/x.log');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('M4: cutting the requirement->case edge breaks the lineage -- the guard goes red', async () => {
  const { mod, dir } = await mutated(
    "addEdge(reqId, caseId, 'covers');",
    '// the covers edge is cut',
  );
  const mutant = mod.buildLineage([traceA, traceB]);
  assert.equal(mutant.edges.filter((e) => e.kind === 'covers').length, 0, 'the mutation cuts the lineage');
  assert.ok(mod.isolatedNodes(mutant).some((n) => n.key === 'FR-A'), 'the requirement becomes falsely isolated');
  // The REAL projection keeps the covers edge and FR-A is not isolated.
  assert.equal(lineage.edges.filter((e) => e.kind === 'covers').length, 1);
  assert.equal(real.isolatedNodes(lineage).some((n) => n.key === 'FR-A'), false);
  fs.rmSync(dir, { recursive: true, force: true });
});