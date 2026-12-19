/**
 * ATS-219 — RTM P0 coverage check (ST probe, READ-ONLY on the repo).
 *
 * Three-way reconciliation (docs/56 §2.2):
 *   docs/02-REQUIREMENTS.md  (the P0 set, parsed from the tables)
 *   coverage matrix          (buildGraph -> indexGraph -> buildCoverageMatrix)
 *   tests/rtm.json + WBS 需求追踪 sheet6 (every P0 must be mapped)
 *
 * The bucket distribution (covered/unverified/failed) is a FACT that is
 * printed, not a pass/fail: unverified P0 requirements make the QUALITY
 * GATE review-required, not this probe broken. The probe exits 1 only
 * when the reconciliation itself is broken (a P0 missing from rtm.json
 * or sheet6, a non-ok reconciliation, or a parse that found no P0).
 *
 * Usage: node tools/ats219-probes/rtm-p0-check.mjs [--root <repoRoot>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildGraph } from '../../server/traceability/builder.mjs';
import { indexGraph } from '../../server/traceability/query.mjs';
import { buildCoverageMatrix } from '../../server/traceability/coverage.mjs';
import { parseP0 } from './lib-p0.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(HERE, '..', '..');

function argOf(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const root = path.resolve(argOf('--root', DEFAULT_ROOT));
console.log(`# ATS-219 RTM P0 check; root: ${root}`);
console.log(`# node ${process.version} platform ${process.platform}`);

// 1. The P0 set comes from the requirements document, never hardcoded.
const reqDoc = fs.readFileSync(path.join(root, 'docs', '02-REQUIREMENTS.md'), 'utf8');
const p0 = parseP0(reqDoc);
if (p0.length === 0) {
  console.log('RESULT: BROKEN -- no P0 requirements parsed from docs/02');
  process.exit(1);
}
console.log(`# P0 parsed from docs/02: ${p0.length} (${p0[0]}..${p0[p0.length - 1]})`);

// 2. The coverage matrix, with its own independent reconciliation.
const view = indexGraph(buildGraph({ root }));
const matrix = buildCoverageMatrix(view);
const byKey = new Map(matrix.rows.map((r) => [r.requirement, r]));
console.log(`# coverage matrix: ${matrix.totals.requirements} requirements, reconciliation.ok=${matrix.reconciliation.ok}`);

// 3. rtm.json must map every P0.
const rtm = JSON.parse(fs.readFileSync(path.join(root, 'tests', 'rtm.json'), 'utf8'));
const rtmByKey = new Map(rtm.map((r) => [r.requirement, r]));
const rtmMissing = [];
for (const key of p0) {
  const row = rtmByKey.get(key);
  if (!row || !row.tests || !String(row.tests).trim()) rtmMissing.push(key);
}

// 4. WBS sheet6 (read-only, python stdlib) must mention every P0.
let sheet6Keys = new Set();
let sheet6Error = null;
try {
  const out = execFileSync('python', [path.join(HERE, 'read_sheet6.py'), path.join(root, 'docs', 'WBS.xlsx')], { encoding: 'utf8' });
  sheet6Keys = new Set(JSON.parse(out).keys);
} catch (err) {
  sheet6Error = String(err.message ?? err).split('\n')[0];
}
const sheet6Missing = sheet6Error ? ['<python unavailable>'] : p0.filter((k) => !sheet6Keys.has(k));

// 5. Per-requirement verdict lines (the transcript the gate consumes).
const rows = [];
for (const key of p0) {
  const row = byKey.get(key);
  const bucket = row ? row.bucket : 'unverified';
  const reasons = row ? row.reasons : ['no-chain'];
  rows.push({ key, bucket, reasons });
  console.log(`${key} bucket=${bucket}${bucket === 'covered' ? '' : ' reasons=' + JSON.stringify(reasons)}`);
}
const covered = rows.filter((r) => r.bucket === 'covered').length;
const unverified = rows.filter((r) => r.bucket === 'unverified').length;
const failed = rows.filter((r) => r.bucket === 'failed').length;

console.log(`# rtm.json missing P0: ${JSON.stringify(rtmMissing)}`);
console.log(`# sheet6 missing P0: ${JSON.stringify(sheet6Missing)}${sheet6Error ? ' error=' + sheet6Error : ''}`);
console.log(`SUMMARY: p0=${p0.length} covered=${covered} unverified=${unverified} failed=${failed} rtmMissing=${rtmMissing.length} sheet6Missing=${sheet6Missing.length} reconciliation=${matrix.reconciliation.ok ? 'ok' : 'broken'}`);

const broken = !matrix.reconciliation.ok;
const gaps = rtmMissing.length > 0 || sheet6Missing.length > 0;
if (broken) {
  console.log('RESULT: BROKEN -- the coverage reconciliation itself failed');
  process.exit(1);
}
if (gaps) {
  console.log('RESULT: GAPS -- the three-way reconciliation named missing mappings above (facts for the quality gate, not hidden)');
  process.exit(1);
}
console.log(`RESULT: OK -- reconciliation holds; ${covered}/${p0.length} P0 covered, ${unverified} unverified, ${failed} failed (facts for the quality gate, not hidden)`);