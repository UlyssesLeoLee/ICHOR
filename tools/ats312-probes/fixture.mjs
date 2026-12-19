/**
 * ATS-312 -- the shared fixture tree for the coverage-matrix tests.
 *
 * A miniature repository with SIX requirements, one per fact the matrix
 * has to tell apart (docs/57 §3):
 *
 *   FR-001  two cases, both observed PASS in a transcript      -> covered
 *   FR-002  one case, old run FAILED then new run PASSED       -> covered
 *           (the LATEST run passed -- the old failure is history)
 *   FR-003  one case, old run PASSED then new run FAILED       -> failed
 *           (the negative control's target: this must NEVER be covered)
 *   FR-004  one case, declared by a script, never executed     -> unverified
 *   FR-005  no test case at all (TBD)                          -> unverified
 *   FR-006  one case, latest attempt status 'blocked'          -> unverified
 *           (the engine did not report an outcome: unknown is not passed)
 *
 * The runtime runs are ordered OLD FIRST in the list, so a mutant that
 * takes the FIRST run instead of the LATEST one reads FR-003's old pass
 * and misclassifies it as covered -- the mutation goes red.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function makeFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats312-fixture-'));
  const write = (rel, content) => {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  };
  write('docs/02-REQUIREMENTS.md', [
    '# Requirements',
    '| FR-001 | 全通过 | P1 |',
    '| FR-002 | 旧败新过 | P1 |',
    '| FR-003 | 旧过新败 | P1 |',
    '| FR-004 | 从未运行 | P1 |',
    '| FR-005 | 无用例 | P1 |',
    '| FR-006 | 环境阻断 | P1 |',
  ].join('\n'));
  write('docs/03-BASIC-DESIGN.md', [
    '# Basic design',
    '| B01 Module One | the shared module |',
  ].join('\n'));
  write('tests/rtm.json', JSON.stringify([
    { requirement: 'FR-001', title: '全通过', status: 'DONE', design: 'B01', tests: 'UT-COV-001、IT-COV-002' },
    { requirement: 'FR-002', title: '旧败新过', status: 'DONE', design: 'B01', tests: 'UT-COV-003' },
    { requirement: 'FR-003', title: '旧过新败', status: 'DONE', design: 'B01', tests: 'UT-COV-004' },
    { requirement: 'FR-004', title: '从未运行', status: 'DONE', design: 'B01', tests: 'ST-COV-005' },
    { requirement: 'FR-005', title: '无用例', status: 'DONE', design: 'B01', tests: 'TBD' },
    { requirement: 'FR-006', title: '环境阻断', status: 'DONE', design: 'B01', tests: 'UT-COV-006' },
  ], null, 2));
  write('tests/test-cases.json', JSON.stringify([
    { id: 'UT-COV-001', level: 'UT', title: 'unit one', status: 'PASS', req: 'FR-001' },
    { id: 'IT-COV-002', level: 'IT', title: 'integration two', status: 'PASS', req: 'FR-001' },
    { id: 'UT-COV-003', level: 'UT', title: 'old fail new pass', status: 'PASS', req: 'FR-002' },
    { id: 'UT-COV-004', level: 'UT', title: 'old pass new fail', status: 'PASS', req: 'FR-003' },
    { id: 'ST-COV-005', level: 'ST', title: 'never ran', status: 'PENDING', req: 'FR-004' },
    { id: 'UT-COV-006', level: 'UT', title: 'blocked', status: 'PENDING', req: 'FR-006' },
  ], null, 2));
  write('tests/cov.test.mjs', [
    "import test from 'node:test';",
    "test('UT-COV-001: unit one', () => {});",
    "test('IT-COV-002: integration two', () => {});",
    "test('UT-COV-003: old fail new pass', () => {});",
    "test('UT-COV-004: old pass new fail', () => {});",
    "test('ST-COV-005: never ran', () => {});",
    "test('UT-COV-006: blocked', () => {});",
  ].join('\n'));
  write('docs/evidence/fx/00-run.log', [
    '✔ UT-COV-001: unit one (1ms)',
    '✔ IT-COV-002: integration two (1ms)',
  ].join('\n'));
  return dir;
}

/**
 * The runtime runs of the fixture. OLD FIRST on purpose (see the header).
 * `startedAt` is the clock the "latest" ordering reads; the blocked run's
 * attempt status maps to outcome 'unknown' in the builder's dialect.
 */
export function coverageRuns() {
  return [
    // The old pass archived evidence: ATS-307's "ever verified" reads it
    // and says `verified` -- the contrast ATS-312's LATEST semantics makes
    // visible (the same requirement is FAILED today).
    { id: 'run-old-pass', status: 'passed', startedAt: '2026-12-01T00:00:00Z',
      attempts: [{ uid: 'att-1', testUid: 'UT-COV-004', status: 'passed' }],
      artifacts: [{ file: 'old-pass.log', size: 10, sha256: 'a'.repeat(64) }] },
    { id: 'run-old-fail', status: 'failed', startedAt: '2026-12-01T00:00:00Z',
      attempts: [{ uid: 'att-2', testUid: 'UT-COV-003', status: 'failed' }] },
    { id: 'run-new-fail', status: 'failed', startedAt: '2026-12-10T00:00:00Z',
      attempts: [{ uid: 'att-3', testUid: 'UT-COV-004', status: 'failed' }] },
    { id: 'run-new-pass', status: 'passed', startedAt: '2026-12-10T00:00:00Z',
      attempts: [{ uid: 'att-4', testUid: 'UT-COV-003', status: 'passed' }] },
    { id: 'run-blocked', status: 'blocked', startedAt: '2026-12-11T00:00:00Z',
      attempts: [{ uid: 'att-5', testUid: 'UT-COV-006', status: 'blocked' }] },
  ];
}