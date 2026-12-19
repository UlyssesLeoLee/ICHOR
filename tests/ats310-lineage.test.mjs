/**
 * ATS-310 -- the lineage transform: unit tests.
 *
 * Synthetic trace answers (the exact shape `traceRequirement()` serves)
 * exercise every rule of the projection: dedupe of shared cases/evidence,
 * isolation on the FULL graph, kind/status filters without dangling
 * edges, the selection detail, and the deterministic layout.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildLineage, isolatedNodes, applyFilters, selectionDetail, toFlowElements,
  LINEAGE_KINDS, KIND_X, ROW_PITCH,
} from '../apps/studio/app/components/lineage-graph.mjs';

const traceA = {
  found: true, requirement: 'FR-A', requirementUid: 'trc_req_a', coverage: 'verified', complete: false,
  chain: [{ kind: 'testcase', nodes: [{ uid: 'trc_case_1', key: 'UT-A-001' }, { uid: 'trc_case_2', key: 'UT-A-002' }] }],
  cases: [
    { testcase: 'UT-A-001', level: 'UT', declaredStatus: 'PASS', present: true,
      evidence: [
        { uid: 'trc_ev_1', file: 'docs/evidence/x.log', sha256: 'abcdef1234567890', subKind: 'transcript' },
        { uid: 'trc_ev_2', file: 'report.json', sha256: null, subKind: 'artifact' },
      ] },
    { testcase: 'UT-A-002', level: 'UT', declaredStatus: 'PENDING', present: true, evidence: [] },
  ],
};
const traceB = {
  found: true, requirement: 'FR-B', requirementUid: 'trc_req_b', coverage: 'uncovered', complete: false,
  chain: [{ kind: 'testcase', nodes: [] }], cases: [],
};
// FR-C SHARES the case and the evidence with FR-A: one node each, two edges.
const traceC = {
  found: true, requirement: 'FR-C', requirementUid: 'trc_req_c', coverage: 'failed', complete: false,
  chain: [{ kind: 'testcase', nodes: [{ uid: 'trc_case_1', key: 'UT-A-001' }] }],
  cases: [
    { testcase: 'UT-A-001', level: 'UT', declaredStatus: 'PASS', present: true,
      evidence: [{ uid: 'trc_ev_1', file: 'docs/evidence/x.log', sha256: 'abcdef1234567890', subKind: 'transcript' }] },
  ],
};
const missing = { found: false, requirement: 'FR-Z', reason: 'no such requirement' };

const lineage = buildLineage([traceA, traceB, traceC, missing]);

test('UT-ATS310-001: the projection has exactly the three kinds and the two edge types', () => {
  assert.deepEqual(LINEAGE_KINDS, ['requirement', 'testcase', 'evidence']);
  assert.equal(lineage.nodes.length, 7, '3 requirements + 2 cases + 2 evidence (shared ones deduped)');
  assert.equal(lineage.edges.length, 5, 'A->c1, A->c2, c1->ev1, c1->ev2, C->c1');
  assert.deepEqual([...new Set(lineage.edges.map((e) => e.kind))].sort(), ['covers', 'verified-by']);
  const kinds = [...new Set(lineage.nodes.map((n) => n.kind))].sort();
  assert.deepEqual(kinds, ['evidence', 'requirement', 'testcase']);
});

test('UT-ATS310-002: a shared case and a shared evidence are ONE node each, with edges per chain', () => {
  assert.equal(lineage.nodes.filter((n) => n.id === 'trc_case_1').length, 1);
  assert.equal(lineage.nodes.filter((n) => n.id === 'trc_ev_1').length, 1);
  const covers = lineage.edges.filter((e) => e.kind === 'covers' && e.target === 'trc_case_1');
  assert.deepEqual(covers.map((e) => e.source).sort(), ['trc_req_a', 'trc_req_c']);
});

test('UT-ATS310-003: a found:false trace is skipped, never invented into a node', () => {
  assert.equal(lineage.nodes.some((n) => n.key === 'FR-Z'), false);
  assert.equal(lineage.traces.has('FR-Z'), false);
});

test('UT-ATS310-004: the requirement with no case is ISOLATED, and only it', () => {
  const isolated = isolatedNodes(lineage);
  assert.deepEqual(isolated.map((n) => n.key), ['FR-B']);
  assert.equal(isolated[0].kind, 'requirement');
});

test('UT-ATS310-005: isolation is computed on the FULL graph -- a filter cannot wash it out', () => {
  const filtered = applyFilters(lineage, { kinds: ['testcase'] });
  assert.equal(filtered.nodes.some((n) => n.key === 'FR-B'), false, 'the filter hides the node');
  assert.deepEqual(isolatedNodes(lineage).map((n) => n.key), ['FR-B'], 'the fact survives the filter');
  const flow = toFlowElements(lineage, { kinds: ['testcase'] });
  assert.equal(flow.nodes.some((n) => n.data.isolated), false, 'no visible node is falsely badged');
});

test('UT-ATS310-006: the kind filter keeps only the chosen kinds and NO dangling edge', () => {
  const filtered = applyFilters(lineage, { kinds: ['requirement'] });
  assert.equal(filtered.nodes.length, 3);
  assert.equal(filtered.edges.length, 0, 'an edge needs both ends');
  const both = applyFilters(lineage, { kinds: ['testcase', 'evidence'] });
  assert.equal(both.nodes.length, 4);
  assert.deepEqual(both.edges.map((e) => e.kind), ['verified-by', 'verified-by']);
});

test('UT-ATS310-007: the status filter matches requirement coverage AND case declaredStatus', () => {
  const pass = applyFilters(lineage, { status: 'PASS' });
  assert.deepEqual(pass.nodes.map((n) => n.key), ['UT-A-001']);
  const verified = applyFilters(lineage, { status: 'verified' });
  assert.deepEqual(verified.nodes.map((n) => n.key), ['FR-A']);
  const archived = applyFilters(lineage, { status: 'archived' });
  assert.equal(archived.nodes.length, 2);
  assert.equal(archived.edges.length, 0);
  const all = applyFilters(lineage, { status: 'all' });
  assert.equal(all.nodes.length, lineage.nodes.length);
});

test('UT-ATS310-008: the selection detail names the cases AND their evidence', () => {
  const detail = selectionDetail(lineage, 'FR-A');
  assert.equal(detail.found, true);
  assert.equal(detail.coverage, 'verified');
  assert.deepEqual(detail.cases.map((c) => c.testcase), ['UT-A-001', 'UT-A-002']);
  assert.equal(detail.evidenceCount, 2);
  assert.deepEqual(detail.cases[0].evidence.map((e) => e.file), ['docs/evidence/x.log', 'report.json']);
  assert.deepEqual(detail.cases[1].evidence, []);
  assert.equal(detail.isolated, false);
});

test('UT-ATS310-009: the selection of the isolated requirement says it is isolated; an unknown one is found:false', () => {
  const b = selectionDetail(lineage, 'FR-B');
  assert.equal(b.isolated, true);
  assert.deepEqual(b.cases, []);
  const z = selectionDetail(lineage, 'FR-Z');
  assert.equal(z.found, false);
});

test('UT-ATS310-010: the layout is deterministic -- columns by kind, rows by sorted key', () => {
  const a = toFlowElements(lineage, {});
  const b = toFlowElements(lineage, {});
  assert.deepEqual(a, b, 'the same data produces the same picture');
  for (const n of a.nodes) {
    assert.equal(n.position.x, KIND_X[n.data.kind]);
    assert.equal(n.position.y % ROW_PITCH, 0);
  }
  const reqColumn = a.nodes.filter((n) => n.data.kind === 'requirement').map((n) => n.data.key);
  assert.deepEqual(reqColumn, ['FR-A', 'FR-B', 'FR-C']);
});

test('UT-ATS310-011: the isolated node carries the badge in its label and a dashed border', () => {
  const { nodes } = toFlowElements(lineage, {});
  const b = nodes.find((n) => n.data.key === 'FR-B');
  assert.ok(b.data.label.startsWith('⚠ 孤立 '), 'the badge is in the label, not colour-only');
  assert.equal(b.data.isolated, true);
  assert.match(b.style.border, /dashed/);
});

test('UT-ATS310-012: the selection highlights the requirement and its incident edges', () => {
  const { nodes, edges } = toFlowElements(lineage, { selected: 'FR-A' });
  const a = nodes.find((n) => n.data.key === 'FR-A');
  assert.match(a.style.border, /#0969da/);
  const highlighted = edges.filter((e) => e.style.stroke === '#0969da');
  assert.deepEqual(highlighted.map((e) => e.id).sort(), [
    'trc_req_a->trc_case_1:covers', 'trc_req_a->trc_case_2:covers',
  ]);
});

test('UT-ATS310-013: every flow edge has both endpoints among the flow nodes (no dangling render)', () => {
  for (const view of [{}, { kinds: ['testcase'] }, { status: 'PASS' }, { kinds: ['requirement', 'evidence'] }]) {
    const { nodes, edges } = toFlowElements(lineage, view);
    const ids = new Set(nodes.map((n) => n.id));
    for (const e of edges) {
      assert.ok(ids.has(e.source) && ids.has(e.target), `edge ${e.id} must have both ends`);
    }
  }
});