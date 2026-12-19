/**
 * ATS-312 -- the coverage matrix: unit tests.
 *
 * The fixture (tools/ats312-probes/fixture.mjs) holds one requirement per
 * fact the matrix must tell apart. The tests assert the THREE buckets,
 * the LATEST-run semantics (old pass + new fail is FAILED, never covered),
 * the reconciliation (totals recomputed from the detail), and the three
 * report serializers.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { buildGraph } from '../server/traceability/builder.mjs';
import { indexGraph } from '../server/traceability/query.mjs';
import {
  COVERAGE_BUCKET, buildCoverageMatrix, reconcileCoverage, bucketFromCases,
  edgeOutcome, latestExecution, coverageJson, coverageCsv, coverageMd, CSV_HEADER,
} from '../server/traceability/coverage.mjs';
import { makeFixture, coverageRuns } from '../tools/ats312-probes/fixture.mjs';

const fixture = makeFixture();
const runs = coverageRuns();
const graph = buildGraph({ root: fixture, runs });
const view = indexGraph(graph);
const matrix = buildCoverageMatrix(view);
const rowOf = (key) => matrix.rows.find((r) => r.requirement === key);

test.after(() => fs.rmSync(fixture, { recursive: true, force: true }));

test('UT-ATS312-001: the six requirements fall into the three buckets exactly as designed', () => {
  const buckets = Object.fromEntries(matrix.rows.map((r) => [r.requirement, r.bucket]));
  assert.deepEqual(buckets, {
    'FR-001': COVERAGE_BUCKET.COVERED,
    'FR-002': COVERAGE_BUCKET.COVERED,
    'FR-003': COVERAGE_BUCKET.FAILED,
    'FR-004': COVERAGE_BUCKET.UNVERIFIED,
    'FR-005': COVERAGE_BUCKET.UNVERIFIED,
    'FR-006': COVERAGE_BUCKET.UNVERIFIED,
  });
});

test('UT-ATS312-002: LATEST run wins -- old fail + new pass is covered, old pass + new fail is FAILED', () => {
  const fr2 = rowOf('FR-002').cases[0];
  assert.equal(fr2.state, 'covered');
  assert.equal(fr2.latestRun.key, 'run-new-pass');
  assert.equal(fr2.executions, 2);
  const fr3 = rowOf('FR-003').cases[0];
  assert.equal(fr3.state, 'failed', 'a recent failure is never counted as coverage');
  assert.equal(fr3.latestRun.key, 'run-new-fail');
  assert.equal(rowOf('FR-003').bucket, COVERAGE_BUCKET.FAILED);
  // ATS-307's "ever verified" stays visible for contrast -- different question.
  assert.equal(rowOf('FR-003').bestCoverage, 'verified');
});

test('UT-ATS312-003: never ran / no case / blocked outcome are three DISTINCT unverified reasons', () => {
  assert.equal(rowOf('FR-004').cases[0].reason, 'no-run');
  assert.equal(rowOf('FR-005').cases.length, 0);
  assert.deepEqual(rowOf('FR-005').reasons, ['no-testcase']);
  const fr6 = rowOf('FR-006').cases[0];
  assert.equal(fr6.reason, 'outcome-unknown');
  assert.equal(fr6.outcome, 'unknown', 'the engine did not report: unknown is not passed');
});

test('UT-ATS312-004: the totals reconcile from the detail -- and an independent recount agrees', () => {
  assert.equal(matrix.reconciliation.ok, true);
  assert.deepEqual(matrix.reconciliation.mismatches, []);
  // The independent recount: walk the ROWS, not the summary.
  let covered = 0, unverified = 0, failed = 0;
  for (const r of matrix.rows) {
    if (!r.cases.length) { unverified += 1; continue; }
    if (r.cases.some((c) => c.state === 'failed')) failed += 1;
    else if (r.cases.every((c) => c.state === 'covered')) covered += 1;
    else unverified += 1;
  }
  assert.deepEqual(matrix.totals, { requirements: matrix.rows.length, covered, unverified, failed });
  assert.deepEqual(matrix.totals, { requirements: 6, covered: 2, unverified: 3, failed: 1 });
});

test('UT-ATS312-005: a tampered TOTAL is named by the reconciliation, not swallowed', () => {
  const tampered = { ...matrix, totals: { ...matrix.totals, covered: matrix.totals.covered + 1 } };
  const rec = reconcileCoverage(tampered);
  assert.equal(rec.ok, false);
  const m = rec.mismatches.find((x) => x.kind === 'total-mismatch' && x.field === 'covered');
  assert.ok(m, 'the covered total mismatch is named');
  assert.equal(m.declared, 3);
  assert.equal(m.recomputed, 2);
});

test('UT-ATS312-006: a tampered BUCKET (failure relabelled as coverage) is named too', () => {
  const rows = matrix.rows.map((r) => r.requirement === 'FR-003' ? { ...r, bucket: 'covered' } : r);
  const rec = reconcileCoverage({ ...matrix, rows });
  assert.equal(rec.ok, false);
  const m = rec.mismatches.find((x) => x.kind === 'bucket-mismatch' && x.requirement === 'FR-003');
  assert.ok(m, 'the bucket mismatch names FR-003');
  assert.equal(m.declared, 'covered');
  assert.equal(m.recomputed, 'failed');
});

test('UT-ATS312-007: runs TIED at the latest timestamp aggregate failed over passed -- a tie never hides a failure', () => {
  const tie = { id: 'run-tie-fail', status: 'failed', startedAt: '2026-12-10T00:00:00Z',
    attempts: [{ uid: 'att-tie', testUid: 'UT-COV-003', status: 'failed' }] };
  const m = buildCoverageMatrix(indexGraph(buildGraph({ root: fixture, runs: [...runs, tie] })));
  const fr2 = m.rows.find((r) => r.requirement === 'FR-002');
  assert.equal(fr2.bucket, COVERAGE_BUCKET.FAILED);
  assert.equal(fr2.cases[0].latestRuns.length, 2, 'both tied runs are reported');
});

test('UT-ATS312-008: a tie of passed and unknown stays UNKNOWN (unverified), not passed', () => {
  const tie = { id: 'run-tie-blocked', status: 'blocked', startedAt: '2026-12-10T00:00:00Z',
    attempts: [{ uid: 'att-tie2', testUid: 'UT-COV-003', status: 'blocked' }] };
  const m = buildCoverageMatrix(indexGraph(buildGraph({ root: fixture, runs: [...runs, tie] })));
  const fr2 = m.rows.find((r) => r.requirement === 'FR-002');
  assert.equal(fr2.cases[0].outcome, 'unknown');
  assert.equal(fr2.bucket, COVERAGE_BUCKET.UNVERIFIED);
});

test('UT-ATS312-009: a timestamped runtime run outranks a clockless transcript run', () => {
  // UT-COV-001 passed in the transcript (no clock). A NEWER runtime fail
  // must win: the transcript is history, the runtime run is the latest.
  const newer = { id: 'run-newer-fail', status: 'failed', startedAt: '2026-12-15T00:00:00Z',
    attempts: [{ uid: 'att-n', testUid: 'UT-COV-001', status: 'failed' }] };
  const m = buildCoverageMatrix(indexGraph(buildGraph({ root: fixture, runs: [...runs, newer] })));
  const fr1 = m.rows.find((r) => r.requirement === 'FR-001');
  assert.equal(fr1.bucket, COVERAGE_BUCKET.FAILED);
  const c = fr1.cases.find((x) => x.testcase === 'UT-COV-001');
  assert.equal(c.latestRun.key, 'run-newer-fail');
});

test('UT-ATS312-010: a ghost test (RTM names it, catalogue does not have it) is unverified with no-testcase', () => {
  const g = buildGraph({
    root: fixture,
    runs: [],
    catalogue: {
      rtm: [{ requirement: 'FR-001', title: 'ghost', status: 'DONE', design: 'B01', tests: 'UT-GHOST-999' }],
      cases: [],
    },
  });
  const m = buildCoverageMatrix(indexGraph(g));
  const row = m.rows[0];
  assert.equal(row.bucket, COVERAGE_BUCKET.UNVERIFIED);
  assert.equal(row.cases[0].present, false);
  assert.equal(row.cases[0].reason, 'no-testcase');
});

test('UT-ATS312-011: the byLevel view counts UT/IT/ST cases by the same three states', () => {
  assert.deepEqual(matrix.byLevel, {
    UT: { cases: 4, covered: 2, unverified: 1, failed: 1 },
    IT: { cases: 1, covered: 1, unverified: 0, failed: 0 },
    ST: { cases: 1, covered: 0, unverified: 1, failed: 0 },
  });
});

test('UT-ATS312-012: the outcome dialect is the builder dialect -- ok beats status, unknown is not passed', () => {
  assert.equal(edgeOutcome({ ok: true, status: 'failed' }), 'passed');
  assert.equal(edgeOutcome({ ok: false, status: 'passed' }), 'failed');
  assert.equal(edgeOutcome({ status: 'expected' }), 'passed');
  assert.equal(edgeOutcome({ status: 'unexpected' }), 'failed');
  assert.equal(edgeOutcome({ status: 'blocked' }), 'unknown');
  assert.equal(edgeOutcome({}), 'unknown');
});

test('UT-ATS312-013: latestExecution on a case with no runs answers none, not passed', () => {
  const uid = view.graph.chains.find((c) => c.requirementKey === 'FR-004').testcases[0];
  const exec = latestExecution(view, uid);
  assert.equal(exec.outcome, 'none');
  assert.deepEqual(exec.latestRuns, []);
  assert.equal(exec.executions, 0);
});

test('UT-ATS312-014: the matrix build is pure -- the graph is not modified, and two builds are byte-identical', () => {
  const before = JSON.stringify(graph);
  const a = coverageJson(buildCoverageMatrix(indexGraph(graph)));
  const b = coverageJson(buildCoverageMatrix(indexGraph(graph)));
  assert.equal(a, b, 'the same tree produces the same report bytes');
  assert.equal(JSON.stringify(graph), before, 'the input graph is untouched');
  assert.deepEqual(JSON.parse(a), JSON.parse(coverageJson(matrix)));
});

test('UT-ATS312-015: the CSV has one row per (requirement, case) pair and its buckets recount to the totals', () => {
  const csv = coverageCsv(matrix);
  const lines = csv.trimEnd().split('\n');
  assert.equal(lines[0], CSV_HEADER.join(','));
  const detail = lines.slice(1).map((l) => l.split(','));
  const expectedRows = matrix.rows.reduce((n, r) => n + Math.max(1, r.cases.length), 0);
  assert.equal(detail.length, expectedRows);
  // Recount the DISTINCT requirements per bucket from the detail alone.
  const perBucket = new Map();
  for (const [req, , bucket] of detail) {
    if (!perBucket.has(bucket)) perBucket.set(bucket, new Set());
    perBucket.get(bucket).add(req);
  }
  assert.equal(perBucket.get('covered').size, matrix.totals.covered);
  assert.equal(perBucket.get('unverified').size, matrix.totals.unverified);
  assert.equal(perBucket.get('failed').size, matrix.totals.failed);
});

test('UT-ATS312-016: CSV fields are RFC4180-escaped (comma, quote, newline)', () => {
  const synthetic = {
    ...matrix,
    rows: [{
      requirement: 'FR-X', uid: 'u', title: 'a,b "quoted"\nline', bucket: 'unverified',
      reasons: [], cases: [], gaps: [], bestCoverage: 'uncovered',
    }],
  };
  const csv = coverageCsv(synthetic);
  assert.ok(csv.includes('"a,b ""quoted""\nline"'), 'the title is quoted and its quotes doubled');
});

test('UT-ATS312-017: the Markdown carries the totals, the verdict and the per-requirement detail', () => {
  const md = coverageMd(matrix);
  assert.ok(md.includes('对账一致'));
  assert.ok(md.includes('| 覆盖（最近运行通过） | 2 |'));
  assert.ok(md.includes('| 失败（最近运行失败） | 1 |'));
  assert.ok(md.includes('### FR-003 — failed'));
  assert.ok(md.includes('run-new-fail'));
  assert.ok(md.includes('无关联用例（no-testcase）'));
});

test('UT-ATS312-018: an untrustworthy matrix says so AT THE TOP of the Markdown', () => {
  const tampered = { ...matrix, totals: { ...matrix.totals, covered: 99 } };
  tampered.reconciliation = reconcileCoverage(tampered);
  const md = coverageMd(tampered);
  assert.ok(md.includes('**对账不一致：本矩阵的总数不可信。**'));
  assert.ok(md.includes('total-mismatch'));
});

test('UT-ATS312-019: bucketFromCases is the closed rule -- failed outranks, partial coverage is unverified', () => {
  assert.equal(bucketFromCases([]), 'unverified');
  assert.equal(bucketFromCases([{ state: 'covered' }, { state: 'failed' }]), 'failed');
  assert.equal(bucketFromCases([{ state: 'covered' }, { state: 'unverified' }]), 'unverified');
  assert.equal(bucketFromCases([{ state: 'covered' }, { state: 'covered' }]), 'covered');
});