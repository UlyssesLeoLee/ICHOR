/**
 * ATS-219 — IT: the RTM P0 check on the REAL repository (read-only).
 * Runs the actual probe as a child process and asserts the three-way
 * reconciliation holds; the bucket distribution is a fact, not asserted
 * to be all-covered (that is the gate's decision, docs/56 §3.2).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseP0 } from '../tools/ats219-probes/lib-p0.mjs';

const root = path.resolve(import.meta.dirname, '..');

test('IT-219-P01: parseP0 on the real docs/02 finds exactly the 29 P0 requirements', () => {
  const doc = fs.readFileSync(path.join(root, 'docs', '02-REQUIREMENTS.md'), 'utf8');
  const p0 = parseP0(doc);
  const fr = p0.filter((k) => k.startsWith('FR-'));
  const nfr = p0.filter((k) => k.startsWith('NFR-'));
  assert.equal(p0.length, 29, `P0 set: ${JSON.stringify(p0)}`);
  assert.equal(fr.length, 20);
  assert.deepEqual(fr, Array.from({ length: 20 }, (_, i) => `FR-${String(i + 1).padStart(3, '0')}`));
  assert.deepEqual(nfr, ['NFR-001', 'NFR-002', 'NFR-003', 'NFR-004', 'NFR-005', 'NFR-008', 'NFR-009', 'NFR-010', 'NFR-011']);
  assert.ok(!p0.includes('FR-021'), 'FR-021 is P1, not in the gate');
  assert.ok(!p0.includes('NFR-006'), 'NFR-006 is P1, not in the gate');
});

test('IT-219-P02: parseP0 tolerates CRLF and excludes P1 rows', () => {
  const md = '| FR-001 | x | y | P0 | z |\r\n| FR-021 | x | y | P1 | z |\r\n| NFR-008 | x | y | P0 | z |\r\n';
  assert.deepEqual(parseP0(md), ['FR-001', 'NFR-008']);
});

test('IT-219-P03: the real probe reconciles docs/02 <-> coverage <-> rtm.json <-> WBS sheet6 and reports gaps honestly', { timeout: 120000 }, () => {
  const r = spawnSync(process.execPath, [path.join(root, 'tools', 'ats219-probes', 'rtm-p0-check.mjs')], { encoding: 'utf8', timeout: 110000 });
  const out = (r.stdout ?? '') + (r.stderr ?? '');
  const m = out.match(/SUMMARY: p0=(\d+) covered=(\d+) unverified=(\d+) failed=(\d+) rtmMissing=(\d+) sheet6Missing=(\d+) reconciliation=(ok|broken)/);
  assert.ok(m, `SUMMARY line missing:\n${out}`);
  const [, p0, covered, unverified, failed, rtmMissing, sheet6Missing, recon] = m;
  assert.equal(Number(p0), 29);
  assert.equal(Number(covered) + Number(unverified) + Number(failed), 29);
  assert.equal(recon, 'ok', 'the coverage reconciliation itself must hold');
  assert.equal(Number(rtmMissing), 0, 'every P0 must be mapped in tests/rtm.json');
  // The exit status must AGREE with the named facts: gaps => exit 1 with
  // RESULT: GAPS; no gaps => exit 0. The bucket distribution is a fact for
  // the quality gate (docs/56 §3.2), never asserted to be all-covered here.
  const hasGaps = Number(rtmMissing) > 0 || Number(sheet6Missing) > 0;
  if (hasGaps) {
    assert.equal(r.status, 1, `gaps must exit 1:\n${out}`);
    assert.match(out, /RESULT: GAPS/);
    assert.match(out, /# sheet6 missing P0: \[.+\]/, 'the missing keys must be NAMED');
  } else {
    assert.equal(r.status, 0, `no gaps must exit 0:\n${out}`);
    assert.match(out, /RESULT: OK/);
  }
});