/**
 * ATS-312 -- the MUTATION NEGATIVE CONTROL of the coverage matrix.
 *
 * A test that passes proves nothing unless it can FAIL. This file MUTATES
 * the coverage module and asserts the property's guard turns RED: the
 * mutant loses the property, the real module keeps it.
 *
 *   M1  the covered total is not recomputable       -> reconciliation red
 *   M2  a failure is counted as coverage            -> the bucket guard red
 *   M3  the LATEST-run ordering is broken           -> old pass hides new fail
 *   M4  the reconciliation is short-circuited       -> tampered totals pass
 *   M5  an unknown outcome is counted as passed     -> blocked becomes covered
 *
 * The mutations are applied to a COPY in a temp directory (the relative
 * imports are rewritten to the real modules' absolute URLs), so the
 * repository's own source is never touched. The source is read with
 * CRLF -> LF normalization (autocrlf checkout vs LF blob -- the wave-1
 * lesson), without weakening any assertion.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { buildGraph } from '../server/traceability/builder.mjs';
import { indexGraph } from '../server/traceability/query.mjs';
import * as real from '../server/traceability/coverage.mjs';
import { makeFixture, coverageRuns } from '../tools/ats312-probes/fixture.mjs';

const root = path.resolve(import.meta.dirname, '..');
const SRC = path.join(root, 'server', 'traceability', 'coverage.mjs');
const TRACE_DIR = path.join(root, 'server', 'traceability');

const fixture = makeFixture();
const graph = buildGraph({ root: fixture, runs: coverageRuns() });
const view = indexGraph(graph);

test.after(() => fs.rmSync(fixture, { recursive: true, force: true }));

async function mutated(from, to) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats312-mut-'));
  // Normalize CRLF -> LF: the committed blob is LF but an autocrlf checkout
  // materializes CRLF; anchors must match both without weakening assertions.
  let text = fs.readFileSync(SRC, 'utf8').replace(/\r\n/g, '\n');
  if (!text.includes(from)) throw new Error(`the mutation anchor is not in the source: ${from}`);
  text = text.replace(from, to);
  for (const sibling of ['model.mjs', 'builder.mjs', 'query.mjs']) {
    text = text.split(`'./${sibling}'`).join(JSON.stringify(pathToFileURL(path.join(TRACE_DIR, sibling)).href));
  }
  const file = path.join(dir, 'coverage.mjs');
  fs.writeFileSync(file, text, 'utf8');
  const mod = await import(`${pathToFileURL(file).href}?v=${Date.now()}-${Math.random()}`);
  return { mod, dir };
}

test('M1: a covered total that cannot be recomputed turns the reconciliation RED', async () => {
  const { mod, dir } = await mutated(
    'covered: rows.filter((r) => r.bucket === COVERAGE_BUCKET.COVERED).length,',
    'covered: rows.length,',
  );
  const mutant = mod.buildCoverageMatrix(indexGraph(graph));
  assert.equal(mutant.totals.covered, mutant.rows.length, 'the mutation inflates the total');
  assert.equal(mutant.reconciliation.ok, false, 'the matrix declares itself untrustworthy');
  assert.ok(mutant.reconciliation.mismatches.some((m) => m.kind === 'total-mismatch' && m.field === 'covered'));
  // The REAL matrix reconciles -- the assertion that goes red if the real
  // totals ever stop being recomputable.
  const actual = real.buildCoverageMatrix(view);
  assert.equal(actual.reconciliation.ok, true);
  assert.equal(actual.totals.covered, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('M2: counting a FAILURE as coverage turns the bucket guard RED', async () => {
  const { mod, dir } = await mutated(
    'if (cases.some((c) => c.state === CASE_STATE.FAILED)) return COVERAGE_BUCKET.FAILED;',
    'if (cases.some((c) => c.state === CASE_STATE.FAILED)) return COVERAGE_BUCKET.COVERED;',
  );
  const mutant = mod.buildCoverageMatrix(indexGraph(graph));
  const fr3 = mutant.rows.find((r) => r.requirement === 'FR-003');
  assert.equal(fr3.bucket, 'covered', 'the mutation hides the failure as coverage');
  // The REAL module keeps FR-003 failed -- and the REAL reconciliation
  // catches the mutant's relabelled row when handed the mutant's matrix.
  const actual = real.buildCoverageMatrix(view);
  assert.equal(actual.rows.find((r) => r.requirement === 'FR-003').bucket, 'failed');
  const cross = real.reconcileCoverage(mutant);
  assert.equal(cross.ok, false);
  assert.ok(cross.mismatches.some((m) => m.kind === 'bucket-mismatch' && m.requirement === 'FR-003'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('M3: breaking the LATEST ordering lets an old pass hide a new failure -- the guard goes RED', async () => {
  const { mod, dir } = await mutated(
    'if (ts > maxTs) maxTs = ts;',
    'if (ts < maxTs) maxTs = ts;',
  );
  const mutant = mod.buildCoverageMatrix(indexGraph(graph));
  const fr3 = mutant.rows.find((r) => r.requirement === 'FR-003');
  assert.notEqual(fr3.bucket, 'failed', 'the mutation loses the latest-failure fact');
  // The REAL ordering reads the NEWEST run: FR-003 stays failed.
  const actual = real.buildCoverageMatrix(view);
  const realFr3 = actual.rows.find((r) => r.requirement === 'FR-003');
  assert.equal(realFr3.bucket, 'failed');
  assert.equal(realFr3.cases[0].latestRun.key, 'run-new-fail');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('M4: short-circuiting the reconciliation lets tampered totals pass -- the guard goes RED', async () => {
  const { mod, dir } = await mutated(
    'return { ok: mismatches.length === 0, mismatches, recomputed };',
    'return { ok: true, mismatches, recomputed };',
  );
  const tampered = {
    ...real.buildCoverageMatrix(view),
    totals: { requirements: 6, covered: 99, unverified: 0, failed: 0 },
  };
  const mutant = mod.reconcileCoverage(tampered);
  assert.equal(mutant.ok, true, 'the mutation blesses the tampered totals');
  // The REAL reconciliation refuses them.
  const actual = real.reconcileCoverage(tampered);
  assert.equal(actual.ok, false);
  assert.ok(actual.mismatches.some((m) => m.kind === 'total-mismatch' && m.field === 'covered'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('M5: counting an UNKNOWN outcome as passed turns the environment-blocked guard RED', async () => {
  const { mod, dir } = await mutated(
    "  return 'unknown';\n}",
    "  return 'passed';\n}",
  );
  const mutant = mod.buildCoverageMatrix(indexGraph(graph));
  const fr6 = mutant.rows.find((r) => r.requirement === 'FR-006');
  assert.equal(fr6.bucket, 'covered', 'the mutation counts the blocked run as coverage');
  // The REAL module keeps the blocked requirement unverified.
  const actual = real.buildCoverageMatrix(view);
  const realFr6 = actual.rows.find((r) => r.requirement === 'FR-006');
  assert.equal(realFr6.bucket, 'unverified');
  assert.equal(realFr6.cases[0].reason, 'outcome-unknown');
  fs.rmSync(dir, { recursive: true, force: true });
});