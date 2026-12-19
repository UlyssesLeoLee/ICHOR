/**
 * ATS-312 -- static structure assertions on the coverage-matrix UI.
 *
 * The repository has no node_modules and this lane has no browser, so the
 * Next component cannot be compiled or driven here (recorded as a boundary
 * in docs/evidence/ATS-312/README.md). What CAN be asserted without a
 * browser is the STRUCTURE the acceptance depends on -- in the style of
 * the ATS-211/ATS-411 guards: the three buckets, the reconciliation badge
 * that never stays silent, the export envelope path, the read-only wire,
 * and the port discipline.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const src = fs.readFileSync(path.join(root, 'apps', 'studio', 'app', 'components', 'CoverageMatrix.tsx'), 'utf8')
  .replace(/\r\n/g, '\n');

test('UI-312-01: the component is a client component delivered as an export (the integrator wires it)', () => {
  assert.ok(src.startsWith("'use client';"), 'the first line is the client directive');
  assert.ok(src.includes('export default function CoverageMatrix('), 'the default export is the component');
  assert.ok(src.includes("import { api } from '../../lib/api';"), 'the data path is the shared api()');
});

test('UI-312-02: the three buckets are the closed set of the server contract', () => {
  assert.ok(src.includes("{ value: 'covered', label: '覆盖'"));
  assert.ok(src.includes("{ value: 'unverified', label: '未验证'"));
  assert.ok(src.includes("{ value: 'failed', label: '失败'"));
  assert.ok(src.includes('最近运行通过') && src.includes('无运行或环境阻断') && src.includes('最近运行失败'),
    'each bucket carries its LATEST-run meaning, not just a colour');
});

test('UI-312-03: the totals bar renders all three counts and the requirement total', () => {
  assert.ok(src.includes('data-region="coverage-totals"'));
  assert.ok(src.includes('matrix.totals[b.value]'));
  assert.ok(src.includes('共 {matrix.totals.requirements} 条需求'));
});

test('UI-312-04: the reconciliation badge is NEVER silent -- a bad matrix says so with every mismatch', () => {
  assert.ok(src.includes('data-region="coverage-reconcile-ok"'));
  assert.ok(src.includes('data-region="coverage-reconcile-bad"'));
  assert.ok(src.includes('对账一致：总数可由明细复算'));
  assert.ok(src.includes('对账不一致：本矩阵的总数不可信。'));
  assert.ok(src.includes('matrix.reconciliation.mismatches.map('), 'every mismatch is listed, not summarised away');
  const badAt = src.indexOf('data-region="coverage-reconcile-bad"');
  const alertAt = src.indexOf('role="alert"', badAt);
  assert.ok(alertAt > badAt && alertAt - badAt < 120, 'the bad badge is an alert, not a footnote');
});

test('UI-312-05: the matrix rows show the bucket and the expandable case detail', () => {
  assert.ok(src.includes('data-region="coverage-table"'));
  assert.ok(src.includes('data-bucket={r.bucket}'));
  assert.ok(src.includes('aria-expanded={!!expanded[r.requirement]}'));
  assert.ok(src.includes('最近运行 {c.latestRun?.key ?? \'无\'}'), 'the detail names the latest run');
  assert.ok(src.includes('无关联用例（no-testcase）'), 'a requirement with no case says so');
});

test('UI-312-06: the level view (UT/IT/ST) and the bucket filter exist', () => {
  assert.ok(src.includes('data-region="coverage-levels"'));
  assert.ok(src.includes('data-region="coverage-filter"'));
  assert.ok(src.includes("filter === 'all' || r.bucket === filter"));
});

test('UI-312-07: the export goes through the ENVELOPE -- the client never re-serializes', () => {
  assert.ok(src.includes("(['json', 'csv', 'md'] as const).map("), 'the three export buttons exist');
  assert.ok(src.includes('data-region={`coverage-export-${f}`}'), 'each button is addressable by format');
  assert.ok(src.includes('api<ExportEnvelope>(`/api/coverage/export?format=${format}`)'),
    'the export asks the server for the file bytes');
  assert.ok(src.includes('new Blob([env.content], { type: env.mediaType })'), 'the client saves the exact bytes');
  assert.ok(src.includes('a.download = env.filename;'), 'the filename comes from the server');
  // One dialect: no client-side CSV/MD serialization.
  assert.equal(/join\(','\)/.test(src), false, 'the component never builds CSV itself');
  assert.equal(src.includes("split('\\n')"), false, 'the component never parses the report either');
});

test('UI-312-08: the component is READ-ONLY -- every request is a GET through api()', () => {
  assert.equal(/'POST'|'PUT'|'DELETE'|'PATCH'/.test(src), false, 'no write method appears anywhere');
  assert.equal(/fetch\(/.test(src), false, 'no raw fetch bypassing the shared api()');
});

test('UI-312-09: the port discipline -- no port literal, no globals.css/page.tsx dependency', () => {
  assert.equal(/:\d{4}\b/.test(src), false, 'no port literal in the component');
  assert.equal(/import\s+['"][^'"]*globals\.css/.test(src), false, 'no globals.css import');
  assert.equal(src.includes("from './page'"), false);
  assert.ok(src.includes('样式全部内联'), 'the boundary is documented in the header');
});