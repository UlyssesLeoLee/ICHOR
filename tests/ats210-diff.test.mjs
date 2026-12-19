import test from 'node:test';
import assert from 'node:assert/strict';
import { unifiedDiff } from '../server/core.mjs';

test('UT-ATSDIFF-01: a changed line produces -/+ with hunk headers', () => {
  const d = unifiedDiff('a\nb\nc\n', 'a\nB\nc\n');
  assert.equal(d.changed, true);
  assert.equal(d.hunks, 1);
  assert.match(d.diff, /^@@ -\d+,\d+ \+\d+,\d+ @@/);
  assert.equal(d.diff.includes('-b'), true);
  assert.equal(d.diff.includes('+B'), true);
  assert.equal(d.diff.includes(' a'), true, 'context lines are kept');
});

test('UT-ATSDIFF-02: identical content is a no-op diff', () => {
  const d = unifiedDiff('same\ntext\n', 'same\ntext\n');
  assert.equal(d.changed, false);
  assert.equal(d.diff, '');
  assert.equal(d.hunks, 0);
});

test('UT-ATSDIFF-03: pure insertion and pure deletion are reported', () => {
  const ins = unifiedDiff('a\nc\n', 'a\nb\nc\n');
  assert.equal(ins.changed, true);
  assert.equal(ins.diff.includes('+b'), true);
  const del = unifiedDiff('a\nb\nc\n', 'a\nc\n');
  assert.equal(del.changed, true);
  assert.equal(del.diff.includes('-b'), true);
});

test('UT-ATSDIFF-04: line endings are preserved verbatim', () => {
  const d = unifiedDiff('a\r\nb\r\n', 'a\r\nB\r\n');
  assert.equal(d.diff.includes('-b\r'), true, 'CR before LF is not stripped');
  assert.equal(d.diff.includes('+B\r'), true);
});

test('UT-ATSDIFF-05: distant changes become separate hunks', () => {
  const before = Array.from({ length: 30 }, (_, i) => `L${i}`).join('\n') + '\n';
  const arr = Array.from({ length: 30 }, (_, i) => `L${i}`);
  arr[1] = 'X'; arr[28] = 'Y';
  const d = unifiedDiff(before, arr.join('\n') + '\n', 2);
  assert.equal(d.hunks, 2);
});

test('UT-ATSDIFF-06: over-limit content is refused', () => {
  const big = 'x'.repeat(1_000_001);
  assert.throws(() => unifiedDiff(big, ''), /DIFF_TOO_LARGE/);
  assert.throws(() => unifiedDiff('', big), /DIFF_TOO_LARGE/);
});

test('UT-ATSDIFF-07: non-string input is refused', () => {
  assert.throws(() => unifiedDiff(null, ''), /INVALID_DIFF_INPUT/);
  assert.throws(() => unifiedDiff('', undefined), /INVALID_DIFF_INPUT/);
});
