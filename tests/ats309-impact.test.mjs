/**
 * ATS-309 -- the impact analysis: unit tests.
 *
 * The properties under test:
 *   * the change ops are a closed vocabulary and apply PURELY;
 *   * nothing is silently repaired (remove-node leaves dangling edges,
 *     add-edge does not dedupe);
 *   * the incremental validation reports dangling references, cycles,
 *     duplicate edges and version mismatches, and tells INTRODUCED
 *     problems from pre-existing ones;
 *   * the impact set is walked along the edges with the RTM row's
 *     binding (a shared design anchor never over-reaches);
 *   * every impacted test case is marked review-required, and an
 *     unchanged requirement produces an EMPTY set.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { buildGraph } from '../server/traceability/builder.mjs';
import { indexGraph } from '../server/traceability/query.mjs';
import { NODE_KIND, EDGE_TYPE, requirementContentHash } from '../server/traceability/model.mjs';
import {
  applyChanges, diffGraphs, validateIncrement,
  assessImpact, assessChanges, REVIEW_STATUS, IMPACT_ISSUE,
} from '../server/traceability/impact.mjs';
import { makeFixture, contentChange } from '../tools/ats309-probes/fixture.mjs';

const fixture = makeFixture();
const graph = buildGraph({ root: fixture });
const view = indexGraph(graph);

test.after(() => fs.rmSync(fixture, { recursive: true, force: true }));

/* --- the content hash ------------------------------------------------ */

test('UT-ATS309-001: the requirement content hash is a pure function of the four content fields', () => {
  const a = requirementContentHash({ title: 't', status: 'DONE', design: 'B01', tests: 'X' });
  const b = requirementContentHash({ tests: 'X', design: 'B01', status: 'DONE', title: 't' });
  assert.equal(a, b, 'field order does not matter');
  assert.match(a, /^[0-9a-f]{64}$/);
  const c = requirementContentHash({ title: 't2', status: 'DONE', design: 'B01', tests: 'X' });
  assert.notEqual(a, c, 'a content change changes the hash');
});

test('UT-ATS309-002: the builder hangs the content hash on the requirement node', () => {
  const req = [...view.nodes.values()].find((n) => n.kind === NODE_KIND.REQUIREMENT && n.key === 'FR-001');
  assert.ok(req);
  assert.equal(req.contentHash, requirementContentHash({
    title: '要件一', status: 'DONE', design: 'B01', tests: 'UT-IMP-001、UT-IMP-002',
  }));
});

/* --- the change ops --------------------------------------------------- */

test('UT-ATS309-010: applyChanges is pure -- the input graph is not modified', () => {
  const before = JSON.stringify(graph);
  const after = applyChanges(graph, [contentChange()]);
  assert.equal(JSON.stringify(graph), before, 'the input is byte-identical');
  assert.notEqual(after, graph);
  const req = after.nodes.find((n) => n.kind === NODE_KIND.REQUIREMENT && n.key === 'FR-001');
  assert.equal(req.title, '要件一（修订）');
});

test('UT-ATS309-011: add-node / update-node / remove-node work, and kind/uid are not overridable', () => {
  let g = applyChanges(graph, [{ op: 'add-node', kind: 'design', key: 'B99', data: { present: true } }]);
  assert.ok(g.nodes.some((n) => n.kind === 'design' && n.key === 'B99'));
  g = applyChanges(g, [{ op: 'update-node', kind: 'design', key: 'B99', data: { kind: 'requirement', uid: 'hack', doc: 'x' } }]);
  const n = g.nodes.find((x) => x.key === 'B99');
  assert.equal(n.kind, 'design', 'the kind cannot be overridden');
  assert.notEqual(n.uid, 'hack', 'the uid cannot be overridden');
  assert.equal(n.doc, 'x');
  g = applyChanges(g, [{ op: 'remove-node', kind: 'design', key: 'B99' }]);
  assert.ok(!g.nodes.some((x) => x.key === 'B99'));
});

test('UT-ATS309-012: remove-node does NOT cascade-delete the edges', () => {
  const g = applyChanges(graph, [{ op: 'remove-node', kind: 'testcase', key: 'UT-IMP-002' }]);
  const caseUid = [...view.nodes.values()].find((n) => n.kind === 'testcase' && n.key === 'UT-IMP-002').uid;
  assert.ok(g.edges.some((e) => e.to === caseUid), 'the edges that named the node stay');
});

test('UT-ATS309-013: add-edge does NOT dedupe -- the duplicate is data the validation reports', () => {
  const e = graph.edges.find((x) => x.type === EDGE_TYPE.COVERS);
  const from = graph.nodes.find((n) => n.uid === e.from);
  const to = graph.nodes.find((n) => n.uid === e.to);
  const g = applyChanges(graph, [{
    op: 'add-edge', from: { kind: from.kind, key: from.key }, to: { kind: to.kind, key: to.key }, type: e.type,
  }]);
  assert.equal(g.edges.filter((x) => x.from === e.from && x.to === e.to && x.type === e.type).length, 2);
});

test('UT-ATS309-014: unknown op / kind / edge type are coded refusals', () => {
  assert.throws(() => applyChanges(graph, [{ op: 'teleport' }]), /IMPACT_UNKNOWN_OP/);
  assert.throws(() => applyChanges(graph, [{ op: 'add-node', kind: 'alien', key: 'x' }]), /IMPACT_UNKNOWN_KIND/);
  assert.throws(() => applyChanges(graph, [{
    op: 'add-edge', from: { kind: 'requirement', key: 'FR-001' }, to: { kind: 'design', key: 'B01' }, type: 'teleports',
  }]), /IMPACT_UNKNOWN_EDGE_TYPE/);
});

test('UT-ATS309-015: duplicate add / missing remove are coded refusals, not silent no-ops', () => {
  assert.throws(() => applyChanges(graph, [{ op: 'add-node', kind: 'requirement', key: 'FR-001' }]), /IMPACT_NODE_EXISTS/);
  assert.throws(() => applyChanges(graph, [{ op: 'remove-node', kind: 'requirement', key: 'FR-999' }]), /IMPACT_NODE_NOT_FOUND/);
  assert.throws(() => applyChanges(graph, [{ op: 'update-node', kind: 'requirement', key: 'FR-999', data: {} }]), /IMPACT_NODE_NOT_FOUND/);
  assert.throws(() => applyChanges(graph, [{
    op: 'remove-edge', from: { kind: 'requirement', key: 'FR-001' }, to: { kind: 'design', key: 'B01' }, type: 'attempted',
  }]), /IMPACT_EDGE_NOT_FOUND/);
});

/* --- the delta --------------------------------------------------------- */

test('UT-ATS309-020: diffGraphs reports added / removed / modified by uid, not by position', () => {
  const after = applyChanges(graph, [
    contentChange(),
    { op: 'add-node', kind: 'design', key: 'B99' },
    { op: 'remove-node', kind: 'testcase', key: 'UT-IMP-003' },
  ]);
  const delta = diffGraphs(graph, after);
  const uidOf = (kind, key) => [...view.nodes.values()].find((n) => n.kind === kind && n.key === key).uid;
  assert.deepEqual(delta.modifiedNodes, [uidOf('requirement', 'FR-001')]);
  assert.deepEqual(delta.removedNodes, [uidOf('testcase', 'UT-IMP-003')]);
  assert.equal(delta.addedNodes.length, 1);
  assert.deepEqual(delta.addedEdges, []);
  assert.deepEqual(delta.removedEdges, []);
});

/* --- the incremental validation ---------------------------------------- */

test('UT-ATS309-030: a clean graph validates ok with no issues', () => {
  const r = validateIncrement(graph, graph);
  assert.equal(r.ok, true);
  assert.deepEqual(r.issues, []);
  assert.equal(r.summary.issues, 0);
});

test('UT-ATS309-031: a removed node leaves dangling references, and they are INTRODUCED', () => {
  const after = applyChanges(graph, [{ op: 'remove-node', kind: 'testcase', key: 'UT-IMP-002' }]);
  const r = validateIncrement(graph, after);
  assert.equal(r.ok, false);
  const dangling = r.issues.filter((i) => i.kind === IMPACT_ISSUE.DANGLING_REFERENCE);
  assert.ok(dangling.length > 0, 'the dangling edges are reported');
  assert.ok(dangling.every((i) => i.introduced), 'this change introduced them');
  const caseUid = [...view.nodes.values()].find((n) => n.kind === 'testcase' && n.key === 'UT-IMP-002').uid;
  assert.ok(dangling.some((i) => i.missing.includes(caseUid)), 'the missing node is named');
  assert.equal(r.summary.byKind[IMPACT_ISSUE.DANGLING_REFERENCE], dangling.length);
});

test('UT-ATS309-032: a duplicate edge is reported with the count and the edge uids', () => {
  const e = graph.edges.find((x) => x.type === EDGE_TYPE.COVERS);
  const from = graph.nodes.find((n) => n.uid === e.from);
  const to = graph.nodes.find((n) => n.uid === e.to);
  const after = applyChanges(graph, [{
    op: 'add-edge', from: { kind: from.kind, key: from.key }, to: { kind: to.kind, key: to.key }, type: e.type,
  }]);
  const r = validateIncrement(graph, after);
  const dup = r.issues.filter((i) => i.kind === IMPACT_ISSUE.DUPLICATE_EDGE);
  assert.equal(dup.length, 1);
  assert.equal(dup[0].count, 2);
  assert.equal(dup[0].introduced, true);
});

test('UT-ATS309-033: a cycle is reported with the nodes of the cycle', () => {
  // testcase -> requirement closes the loop requirement -> design -> testcase.
  const after = applyChanges(graph, [{
    op: 'add-edge', from: { kind: 'testcase', key: 'UT-IMP-001' }, to: { kind: 'requirement', key: 'FR-001' }, type: EDGE_TYPE.COVERS,
  }]);
  const r = validateIncrement(graph, after);
  const cycles = r.issues.filter((i) => i.kind === IMPACT_ISSUE.CYCLE);
  assert.ok(cycles.length > 0, 'the cycle is reported');
  assert.equal(cycles[0].introduced, true);
  assert.ok(cycles[0].nodes.length >= 3);
});

test('UT-ATS309-034: a graph schema version mismatch is reported', () => {
  const after = { ...graph, version: 99 };
  const r = validateIncrement(graph, after);
  const v = r.issues.filter((i) => i.kind === IMPACT_ISSUE.VERSION_MISMATCH && i.scope === 'graph');
  assert.equal(v.length, 1);
  assert.equal(v[0].actual, 99);
  assert.equal(v[0].introduced, true);
});

test('UT-ATS309-035: an edge endpoint hash that no longer matches the node content is reported', () => {
  const req = [...view.nodes.values()].find((n) => n.kind === NODE_KIND.REQUIREMENT && n.key === 'FR-001');
  const after = applyChanges(graph, [
    contentChange(),
    {
      op: 'add-edge', from: { kind: 'requirement', key: 'FR-001' }, to: { kind: 'design', key: 'B01' },
      type: EDGE_TYPE.DESIGNS, data: { fromHash: req.contentHash },
    },
  ]);
  // The added edge duplicates the existing designs edge -- that is a
  // separate issue; the version mismatch is what this test asserts.
  const r = validateIncrement(graph, after);
  const v = r.issues.filter((i) => i.kind === IMPACT_ISSUE.VERSION_MISMATCH && i.scope === 'edge-endpoint');
  assert.equal(v.length, 1);
  assert.equal(v[0].declared, req.contentHash);
  assert.notEqual(v[0].expected, req.contentHash);
  assert.equal(v[0].introduced, true);
});

test('UT-ATS309-036: a pre-existing problem is still reported, but marked NOT introduced', () => {
  const broken = applyChanges(graph, [{ op: 'remove-node', kind: 'testcase', key: 'UT-IMP-002' }]);
  const unrelated = applyChanges(broken, [{ op: 'add-node', kind: 'design', key: 'B99' }]);
  const r = validateIncrement(broken, unrelated);
  assert.equal(r.ok, false, 'ok answers for ALL issues');
  const dangling = r.issues.filter((i) => i.kind === IMPACT_ISSUE.DANGLING_REFERENCE);
  assert.ok(dangling.length > 0);
  assert.ok(dangling.every((i) => i.introduced === false), 'this delta did not touch them');
  assert.equal(r.summary.introduced, 0);
});

/* --- the impact assessment ---------------------------------------------- */

test('UT-ATS309-040: the impact set walks the chain and marks every testcase review-required', () => {
  const r = assessImpact(view, { requirement: 'FR-001' });
  assert.equal(r.found, true);
  assert.equal(r.changed, true);
  assert.equal(r.reason, 'content-hash-not-provided');
  assert.deepEqual(r.testcases.map((t) => t.key).sort(), ['UT-IMP-001', 'UT-IMP-002']);
  assert.ok(r.testcases.every((t) => t.reviewStatus === REVIEW_STATUS.REVIEW_REQUIRED));
  assert.equal(r.summary.reviewRequired, 2);
  assert.ok(r.scripts.some((s) => s.file === 'tests/imp.test.mjs'), 'the script hop is reached');
  assert.ok(r.runs.length > 0, 'the run hop is reached');
  assert.ok(r.evidence.length > 0, 'the evidence hop is reached');
});

test('UT-ATS309-041: a SHARED design anchor does not over-reach into another row\'s tests', () => {
  const r = assessImpact(view, { requirement: 'FR-001' });
  assert.ok(!r.testcases.some((t) => t.key === 'UT-IMP-003'), 'FR-002\'s case is not in FR-001\'s set');
  const r2 = assessImpact(view, { requirement: 'FR-002' });
  assert.deepEqual(r2.testcases.map((t) => t.key), ['UT-IMP-003']);
});

test('UT-ATS309-042: an unchanged content hash means changed:false and an EMPTY set', () => {
  const req = [...view.nodes.values()].find((n) => n.kind === NODE_KIND.REQUIREMENT && n.key === 'FR-001');
  const r = assessImpact(view, { requirement: 'FR-001', hash: req.contentHash });
  assert.equal(r.changed, false);
  assert.equal(r.reason, 'content-unchanged');
  assert.equal(r.testcases.length, 0);
  assert.equal(r.summary.reviewRequired, 0);
});

test('UT-ATS309-043: a different content hash means changed:true', () => {
  const r = assessImpact(view, { requirement: 'FR-001', hash: '0'.repeat(64) });
  assert.equal(r.changed, true);
  assert.equal(r.reason, 'content-changed');
  assert.equal(r.summary.reviewRequired, 2);
});

test('UT-ATS309-044: an unknown requirement is reported, not answered with an empty set', () => {
  const r = assessImpact(view, { requirement: 'FR-999' });
  assert.equal(r.found, false);
  assert.match(r.reason, /FR-999/);
});

test('UT-ATS309-045: a broken hop is a NOTE, not a silent skip', () => {
  const r = assessImpact(view, { requirement: 'FR-001' });
  // UT-IMP-002 has a script but no transcript line: the run hop is
  // broken, and the answer says so instead of skipping it silently.
  assert.ok(r.notes.some((n) => n.includes('UT-IMP-002') && n.includes('run hop')),
    `the broken run hop is named: ${JSON.stringify(r.notes)}`);
});

test('UT-ATS309-046: the ghost test (no catalogue entry, sole-owner anchor) is impacted and marked', () => {
  const r = assessImpact(view, { requirement: 'FR-003' });
  assert.equal(r.testcases.length, 1);
  assert.equal(r.testcases[0].key, 'UT-GHOST-001');
  assert.equal(r.testcases[0].present, false);
  assert.equal(r.testcases[0].reviewStatus, REVIEW_STATUS.REVIEW_REQUIRED);
});

/* --- the change-set assessment ------------------------------------------- */

test('UT-ATS309-050: a content change is classified content-changed and marks the tests', () => {
  const after = applyChanges(graph, [contentChange()]);
  const r = assessChanges({ before: graph, after, requirement: 'FR-001' });
  assert.equal(r.changed, true);
  assert.equal(r.reason, 'content-changed');
  assert.equal(r.summary.reviewRequired, 2);
  assert.ok(r.testcases.every((t) => t.reasons.includes('content-changed')));
  assert.equal(r.validation.ok, true, 'a content change breaks no structure');
});

test('UT-ATS309-051: a link change is classified links-changed and assessed on the AFTER graph', () => {
  const after = applyChanges(graph, [{
    op: 'remove-edge', from: { kind: 'design', key: 'B01' }, to: { kind: 'testcase', key: 'UT-IMP-002' }, type: EDGE_TYPE.COVERS,
  }]);
  const r = assessChanges({ before: graph, after, requirement: 'FR-001' });
  assert.equal(r.reason, 'links-changed');
  assert.deepEqual(r.testcases.map((t) => t.key), ['UT-IMP-001'], 'the unlinked case left the set');
  assert.equal(r.validation.ok, true, 'a clean edge removal breaks no structure');
});

test('UT-ATS309-052: a REMOVED requirement is assessed on the BEFORE graph', () => {
  const after = applyChanges(graph, [{ op: 'remove-node', kind: 'requirement', key: 'FR-001' }]);
  const r = assessChanges({ before: graph, after, requirement: 'FR-001' });
  assert.equal(r.reason, 'requirement-removed');
  assert.equal(r.changed, true);
  assert.equal(r.summary.reviewRequired, 2, 'the tests it used to reach are marked');
  assert.equal(r.validation.ok, false, 'the removal left dangling edges');
  assert.ok(r.validation.issues.some((i) => i.kind === IMPACT_ISSUE.DANGLING_REFERENCE));
});

test('UT-ATS309-053: an ADDED requirement is classified requirement-added', () => {
  const after = applyChanges(graph, [{ op: 'add-node', kind: 'requirement', key: 'FR-004', data: { title: 'new' } }]);
  const r = assessChanges({ before: graph, after, requirement: 'FR-004' });
  assert.equal(r.reason, 'requirement-added');
  assert.equal(r.changed, true);
  assert.equal(r.testcases.length, 0);
  assert.ok(r.notes.some((n) => n.includes('no linked test case')));
});

test('UT-ATS309-054: no change means changed:false, reason unchanged, zero marks', () => {
  const after = applyChanges(graph, [{ op: 'add-node', kind: 'design', key: 'B99' }]);
  const r = assessChanges({ before: graph, after, requirement: 'FR-001' });
  assert.equal(r.changed, false);
  assert.equal(r.reason, 'unchanged');
  assert.equal(r.summary.reviewRequired, 0);
});

test('UT-ATS309-055: content AND links changed is its own classification', () => {
  const after = applyChanges(graph, [
    contentChange(),
    { op: 'remove-edge', from: { kind: 'design', key: 'B01' }, to: { kind: 'testcase', key: 'UT-IMP-002' }, type: EDGE_TYPE.COVERS },
  ]);
  const r = assessChanges({ before: graph, after, requirement: 'FR-001' });
  assert.equal(r.reason, 'content-and-links-changed');
});

test('UT-ATS309-056: the caller-held hash decides content change when given', () => {
  const req = [...view.nodes.values()].find((n) => n.kind === NODE_KIND.REQUIREMENT && n.key === 'FR-001');
  const after = applyChanges(graph, [contentChange()]);
  // The caller already holds the NEW hash: from the caller's viewpoint
  // the content did not change, and no link moved either.
  const newReq = after.nodes.find((n) => n.kind === NODE_KIND.REQUIREMENT && n.key === 'FR-001');
  const r = assessChanges({ before: graph, after, requirement: 'FR-001', hash: newReq.contentHash });
  assert.equal(r.changed, false);
  // The caller holds the OLD hash: changed.
  const r2 = assessChanges({ before: graph, after, requirement: 'FR-001', hash: req.contentHash });
  assert.equal(r2.changed, true);
});

test('UT-ATS309-057: an unknown requirement in BOTH graphs is reported with the validation attached', () => {
  const r = assessChanges({ before: graph, after: graph, requirement: 'FR-999' });
  assert.equal(r.found, false);
  assert.match(r.reason, /FR-999/);
  assert.equal(r.validation.ok, true);
});

test('UT-ATS309-058: the assessment writes nothing -- graph, fixture and marks are read-only facts', () => {
  const graphBefore = JSON.stringify(graph);
  const filesBefore = fs.readdirSync(fixture).sort().join(',');
  assessImpact(view, { requirement: 'FR-001' });
  assessChanges({ before: graph, after: applyChanges(graph, [contentChange()]), requirement: 'FR-001' });
  assert.equal(JSON.stringify(graph), graphBefore);
  assert.equal(fs.readdirSync(fixture).sort().join(','), filesBefore);
  // The mark lives in the ANSWER; the graph's testcase nodes carry no
  // reviewStatus field at all.
  assert.ok(graph.nodes.every((n) => n.reviewStatus === undefined));
});