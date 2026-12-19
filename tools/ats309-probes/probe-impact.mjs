/**
 * ATS-309 -- the reproducible impact-analysis probe over the REAL repository.
 *
 * The demo the ticket asks for, re-runnable on any checkout:
 *
 *   1. build the platform's own traceability graph and validate it
 *      incrementally against itself (the clean baseline must be ok);
 *   2. assess one requirement's impact (FR-015 -- the requirement whose
 *      chain reaches evidence) and print the review-required set;
 *   3. hold the CURRENT content hash -> changed:false, empty set;
 *   4. simulate a content change (update-node with a NEW hash computed
 *      by the same pure function) -> content-changed, marks reappear;
 *   5. simulate a link change (remove one covers edge of the row) ->
 *      links-changed, the unlinked case leaves the set.
 *
 * Every step ASSERTS its expectation; the probe prints RESULT: OK only
 * when all of them held. Nothing is written to the repository.
 */
import path from 'node:path';
import fs from 'node:fs';
import { buildGraph } from '../../server/traceability/builder.mjs';
import { indexGraph } from '../../server/traceability/query.mjs';
import { EDGE_TYPE, requirementContentHash } from '../../server/traceability/model.mjs';
import {
  applyChanges, validateIncrement, assessImpact, assessChanges, REVIEW_STATUS,
} from '../../server/traceability/impact.mjs';

const root = path.resolve(import.meta.dirname, '..', '..');
let failures = 0;
const check = (ok, label) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures += 1;
};

const graph = buildGraph({ root });
const view = indexGraph(graph);
console.log(`graph: nodes=${graph.nodes.length} edges=${graph.edges.length} chains=${graph.chains.length}`);

/* 1. the clean baseline validates ok */
const clean = validateIncrement(graph, graph);
check(clean.ok, `the real graph validates clean (issues=${clean.summary.issues})`);

/* 2. one requirement's impact */
const REQ = 'FR-015';
const impact = assessImpact(view, { requirement: REQ });
check(impact.found && impact.changed, `${REQ}: found and treated as changed`);
check(impact.summary.reviewRequired > 0, `${REQ}: review-required=${impact.summary.reviewRequired}`);
check(impact.testcases.every((t) => t.reviewStatus === REVIEW_STATUS.REVIEW_REQUIRED),
  `${REQ}: every impacted testcase carries the mark`);
check(impact.scripts.length > 0, `${REQ}: scripts=${impact.scripts.length}`);
check(impact.runs.length > 0 && impact.evidence.length > 0,
  `${REQ}: runs=${impact.runs.length} evidence=${impact.evidence.length}`);
console.log(`impact: testcases=${impact.summary.testcases} scripts=${impact.summary.scripts} runs=${impact.summary.runs} evidence=${impact.summary.evidence}`);
for (const t of impact.testcases.slice(0, 5)) console.log(`  ${t.reviewStatus}  ${t.key}`);
if (impact.testcases.length > 5) console.log(`  ... ${impact.testcases.length - 5} more`);

/* 3. the current hash means no change */
const same = assessImpact(view, { requirement: REQ, hash: impact.contentHash });
check(same.changed === false && same.summary.reviewRequired === 0,
  `${REQ}: holding the current hash answers changed:false`);

/* 4. a simulated content change */
const rtmRow = JSON.parse(fs.readFileSync(path.join(root, 'tests', 'rtm.json'), 'utf8'))
  .find((r) => r.requirement === REQ);
const newHash = requirementContentHash({
  title: `${rtmRow.title ?? ''}（修订）`, status: rtmRow.status, design: rtmRow.design, tests: rtmRow.tests,
});
const contentAfter = applyChanges(graph, [{
  op: 'update-node', kind: 'requirement', key: REQ, data: { contentHash: newHash },
}]);
const content = assessChanges({ before: graph, after: contentAfter, requirement: REQ });
check(content.reason === 'content-changed', `${REQ}: content change classified content-changed`);
check(content.summary.reviewRequired === impact.summary.reviewRequired,
  `${REQ}: the same tests are marked after a content change`);
check(content.validation.ok, `${REQ}: a content change breaks no structure`);

/* 5. a simulated link change */
const chainRow = graph.chains.find((c) => c.requirementKey === REQ);
const firstCase = graph.nodes.find((n) => n.uid === chainRow.testcases[0]);
const coversEdge = graph.edges.find((e) => e.type === EDGE_TYPE.COVERS && e.to === firstCase.uid && e.requirement === chainRow.requirement);
const linkAfter = applyChanges(graph, [{
  op: 'remove-edge',
  from: { kind: graph.nodes.find((n) => n.uid === coversEdge.from).kind, key: graph.nodes.find((n) => n.uid === coversEdge.from).key },
  to: { kind: firstCase.kind, key: firstCase.key },
  type: EDGE_TYPE.COVERS,
}]);
const link = assessChanges({ before: graph, after: linkAfter, requirement: REQ });
check(link.reason === 'links-changed', `${REQ}: link change classified links-changed`);
check(!link.testcases.some((t) => t.key === firstCase.key), `${REQ}: the unlinked case ${firstCase.key} left the set`);
check(link.validation.ok, `${REQ}: a clean edge removal breaks no structure`);

console.log(failures === 0
  ? 'RESULT: OK -- the impact analysis demo held every expectation on the real repository.'
  : `RESULT: MISMATCH -- ${failures} expectation(s) failed.`);
process.exit(failures === 0 ? 0 : 1);