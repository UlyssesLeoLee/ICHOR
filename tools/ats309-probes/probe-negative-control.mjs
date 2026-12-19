/**
 * ATS-309 -- the NEGATIVE-CONTROL injection probe.
 *
 * A check is only worth trusting if it can FAIL. This probe injects one
 * defect at a time into the REAL repository's graph and asserts the
 * validation / assessment CATCHES it. A control is "red" when the
 * injected defect is caught -- red is the GOOD outcome here: it means
 * the guard has discriminative power.
 *
 *   C1  remove a testcase node        -> dangling-reference reported
 *   C2  duplicate an existing edge    -> duplicate-edge reported
 *   C3  close a loop case->requirement-> cycle reported
 *   C4  bump the graph schema version -> version-mismatch (graph)
 *   C5  declare a stale endpoint hash -> version-mismatch (edge-endpoint)
 *   C6  change a requirement's content-> every impacted test review-required
 *   C7  remove the requirement itself -> its former tests review-required
 *
 * Nothing is written to the repository; every injection lives in the
 * in-memory changed graph.
 */
import path from 'node:path';
import { buildGraph } from '../../server/traceability/builder.mjs';
import { indexGraph } from '../../server/traceability/query.mjs';
import { EDGE_TYPE } from '../../server/traceability/model.mjs';
import {
  applyChanges, validateIncrement, assessImpact, assessChanges, REVIEW_STATUS,
} from '../../server/traceability/impact.mjs';

const root = path.resolve(import.meta.dirname, '..', '..');
const graph = buildGraph({ root });
const view = indexGraph(graph);

let red = 0;
let total = 0;
const control = (ok, label) => {
  total += 1;
  if (ok) red += 1;
  console.log(`${ok ? 'RED (caught)' : 'GREEN (MISSED)'}  ${label}`);
};

const REQ = 'FR-015';
const chainRow = graph.chains.find((c) => c.requirementKey === REQ);
const caseNode = graph.nodes.find((n) => n.uid === chainRow.testcases[0]);
const reqNode = graph.nodes.find((n) => n.uid === chainRow.requirement);

/* C1: the dangling reference a removal leaves */
{
  const after = applyChanges(graph, [{ op: 'remove-node', kind: caseNode.kind, key: caseNode.key }]);
  const r = validateIncrement(graph, after);
  control(!r.ok && r.issues.some((i) => i.kind === 'dangling-reference' && i.introduced),
    `C1 removing ${caseNode.key} leaves dangling references, reported as introduced`);
}

/* C2: the duplicate edge */
{
  const e = graph.edges.find((x) => x.type === EDGE_TYPE.COVERS && x.requirement === reqNode.uid);
  const from = graph.nodes.find((n) => n.uid === e.from);
  const to = graph.nodes.find((n) => n.uid === e.to);
  const after = applyChanges(graph, [{
    op: 'add-edge', from: { kind: from.kind, key: from.key }, to: { kind: to.kind, key: to.key }, type: e.type,
  }]);
  const r = validateIncrement(graph, after);
  control(r.issues.some((i) => i.kind === 'duplicate-edge' && i.introduced),
    'C2 duplicating a covers edge is reported');
}

/* C3: the cycle */
{
  const after = applyChanges(graph, [{
    op: 'add-edge', from: { kind: caseNode.kind, key: caseNode.key }, to: { kind: reqNode.kind, key: reqNode.key }, type: EDGE_TYPE.COVERS,
  }]);
  const r = validateIncrement(graph, after);
  control(r.issues.some((i) => i.kind === 'cycle' && i.introduced),
    'C3 closing a loop testcase->requirement is reported');
}

/* C4: the schema version mismatch */
{
  const r = validateIncrement(graph, { ...graph, version: 99 });
  control(r.issues.some((i) => i.kind === 'version-mismatch' && i.scope === 'graph'),
    'C4 a wrong graph schema version is reported');
}

/* C5: the stale endpoint hash */
{
  const after = applyChanges(graph, [{
    op: 'add-edge', from: { kind: reqNode.kind, key: reqNode.key }, to: { kind: 'design', key: 'B99-NEGCTL' },
    type: EDGE_TYPE.DESIGNS, data: { fromHash: '0'.repeat(64) },
  }, { op: 'add-node', kind: 'design', key: 'B99-NEGCTL' }]);
  const r = validateIncrement(graph, after);
  control(r.issues.some((i) => i.kind === 'version-mismatch' && i.scope === 'edge-endpoint'),
    'C5 an edge declaring a stale endpoint hash is reported');
}

/* C6: the content change marks every impacted test */
{
  // The fixture helper computes the hash for FR-001's row; for the real
  // repository the change is expressed with an explicitly different hash.
  const after = applyChanges(graph, [{
    op: 'update-node', kind: 'requirement', key: REQ, data: { contentHash: '1'.repeat(64) },
  }]);
  const r = assessChanges({ before: graph, after, requirement: REQ });
  control(r.reason === 'content-changed'
    && r.summary.reviewRequired > 0
    && r.testcases.every((t) => t.reviewStatus === REVIEW_STATUS.REVIEW_REQUIRED),
    `C6 a content change marks all ${r.summary.reviewRequired} impacted tests review-required`);
}

/* C7: the removed requirement's former tests are marked */
{
  const after = applyChanges(graph, [{ op: 'remove-node', kind: 'requirement', key: REQ }]);
  const r = assessChanges({ before: graph, after, requirement: REQ });
  const baseline = assessImpact(view, { requirement: REQ });
  control(r.reason === 'requirement-removed'
    && r.summary.reviewRequired === baseline.summary.reviewRequired
    && r.testcases.every((t) => t.reviewStatus === REVIEW_STATUS.REVIEW_REQUIRED),
    'C7 removing the requirement marks its former tests on the BEFORE graph');
}

console.log(`controls red: ${red} / ${total}`);
console.log(red === total
  ? 'RESULT: OK -- every injected defect was caught.'
  : 'RESULT: MISMATCH -- at least one injected defect was missed.');
process.exit(red === total ? 0 : 1);