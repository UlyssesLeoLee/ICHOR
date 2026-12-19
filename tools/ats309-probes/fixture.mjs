/**
 * ATS-309 -- the shared fixture tree for the impact tests and probes.
 *
 * A miniature repository the graph builder can really read: an RTM, a
 * test catalogue, a requirements document, a design document, a script
 * that declares the cases, and a transcript that observed two of them.
 *
 * The fixture is built to exercise the PRECISION of the impact walk:
 *
 *   * FR-001 and FR-002 SHARE the design anchor B01. FR-001 lists
 *     UT-IMP-001/002, FR-002 lists UT-IMP-003. An impact walk that goes
 *     through the anchor without reading the covers edge's requirement
 *     binding would pull UT-IMP-003 into FR-001's set -- the fixture
 *     makes that over-reach visible.
 *   * FR-003 names a test the catalogue does not have (UT-GHOST-001):
 *     the ghost node exists with `present:false`, its covers edge has
 *     NO requirement binding, and its design anchor (UC-01) belongs to
 *     FR-003 alone -- the sole-owner path of the walk.
 *   * UT-IMP-002 has no transcript line: its chain is broken at the run
 *     hop, and the assessment must SAY so (a note), not hide it.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { requirementContentHash } from '../../server/traceability/model.mjs';

export function makeFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats309-fixture-'));
  const write = (rel, content) => {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  };
  write('docs/02-REQUIREMENTS.md', [
    '# Requirements',
    '| FR-001 | 要件一 | P1 |',
    '| FR-002 | 要件二 | P1 |',
    '| FR-003 | 要件三 | P1 |',
    '',
    '**UC-01 导入**',
  ].join('\n'));
  write('docs/03-BASIC-DESIGN.md', [
    '# Basic design',
    '| B01 Module One | the shared module |',
  ].join('\n'));
  write('tests/rtm.json', JSON.stringify([
    { requirement: 'FR-001', title: '要件一', status: 'DONE', design: 'B01', tests: 'UT-IMP-001、UT-IMP-002' },
    { requirement: 'FR-002', title: '要件二', status: 'DONE', design: 'B01', tests: 'UT-IMP-003' },
    { requirement: 'FR-003', title: '要件三', status: 'DONE', design: 'UC-01', tests: 'UT-GHOST-001' },
  ], null, 2));
  write('tests/test-cases.json', JSON.stringify([
    { id: 'UT-IMP-001', level: 'UT', title: 'case one', status: 'PASS', req: 'FR-001' },
    { id: 'UT-IMP-002', level: 'UT', title: 'case two', status: 'PENDING', req: 'FR-001' },
    { id: 'UT-IMP-003', level: 'UT', title: 'case three', status: 'PASS', req: 'FR-002' },
  ], null, 2));
  write('tests/imp.test.mjs', [
    "import test from 'node:test';",
    "test('UT-IMP-001: case one', () => {});",
    "test('UT-IMP-002: case two', () => {});",
    "test('UT-IMP-003: case three', () => {});",
  ].join('\n'));
  write('docs/evidence/fx/00-run.log', [
    '✔ UT-IMP-001: case one (1ms)',
    '✔ UT-IMP-003: case three (1ms)',
  ].join('\n'));
  return dir;
}

/**
 * The change that expresses "FR-001's content changed" (a new title).
 * The NEW content hash is computed with the SAME pure function the
 * builder uses -- one dialect, never two (docs/47 §3.1).
 */
export function contentChange(newTitle = '要件一（修订）') {
  return {
    op: 'update-node',
    kind: 'requirement',
    key: 'FR-001',
    data: {
      title: newTitle,
      contentHash: requirementContentHash({
        title: newTitle,
        status: 'DONE',
        design: 'B01',
        tests: 'UT-IMP-001、UT-IMP-002',
      }),
    },
  };
}