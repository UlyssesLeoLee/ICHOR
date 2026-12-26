/**
 * ATS-407 泳道 B -- injected-defect negative controls (red/green in pairs).
 *
 * Run: node --test tests/ats407-view-mutation.test.mjs
 *
 * The GREEN baseline runs the unmutated UT; then each mutation is applied to a
 * scratch copy of columns.mjs / DiffReviewPanel.tsx under os.tmpdir() and MUST
 * turn the NAMED assertion RED. The real worktree is never modified.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const COLUMNS = 'apps/studio/app/components/diff-review/columns.mjs';
const PANEL = 'apps/studio/app/components/diff-review/DiffReviewPanel.tsx';
const UT = 'tests/ats407-view.test.mjs';

function runUt(testFile, env = {}) {
  // A child `node --test` must not inherit NODE_TEST_CONTEXT from the outer
  // runner, or Node skips running the child's test files as "recursive".
  const childEnv = { ...process.env, ...env };
  delete childEnv.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ['--test', testFile], {
    cwd: ROOT,
    env: childEnv,
    encoding: 'utf8',
    windowsHide: true,
  });
  return { code: r.status === null ? -1 : r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

function mutatedRun(target, pairs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats407-view-mut-'));
  const colsCopy = path.join(dir, COLUMNS);
  const panelCopy = path.join(dir, PANEL);
  const utCopy = path.join(dir, UT);
  for (const p of [colsCopy, panelCopy, utCopy]) fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.copyFileSync(path.join(ROOT, COLUMNS), colsCopy);
  fs.copyFileSync(path.join(ROOT, PANEL), panelCopy);
  fs.copyFileSync(path.join(ROOT, UT), utCopy);
  const editTarget = target === 'columns' ? colsCopy : panelCopy;
  // Normalise the scratch copy to LF so anchors are deterministic under both
  // autocrlf=true (CRLF worktree) and LF-only worktrees/git config.
  let text = fs.readFileSync(editTarget, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of pairs) {
    const anchor = String(from).replace(/\r\n/g, '\n');
    const replacement = String(to).replace(/\r\n/g, '\n');
    assert.ok(text.includes(anchor), `mutation anchor not found in ${target}: ${anchor.slice(0, 100)}`);
    text = text.replace(anchor, replacement);
  }
  fs.writeFileSync(editTarget, text, 'utf8');
  return runUt(utCopy, { ATS407_COLUMNS_PATH: colsCopy, ATS407_PANEL_PATH: panelCopy });
}

function redFor(id, expectedTitle, target, pairs) {
  const r = mutatedRun(target, pairs);
  assert.notEqual(r.code, 0, `${id}: mutated tree unexpectedly passed`);
  assert.match(r.out, /not ok/, `${id}: no failing test in output`);
  assert.ok(r.out.includes(`not ok`) && r.out.includes(expectedTitle),
    `${id}: expected ${expectedTitle} to fail, got:\n${r.out.slice(0, 2000)}`);
  assert.match(r.out, /# fail [1-9]\d*/, `${id}: missing # fail count`);
}

test('GREEN: unmutated view model and component source pass all assertions', () => {
  const r = runUt(path.join(ROOT, UT));
  assert.equal(r.code, 0, `unmutated tree failed:\n${r.out.slice(0, 3000)}`);
  assert.match(r.out, /# pass 10/);
  assert.match(r.out, /# fail 0/);
});

test('M1 removing the add-row left padding turns alignment red', () => {
  redFor('M1', 'UT-407-V02', 'columns', [[
    '        left.push(emptyCell(path, hunkIndex, rowIndex, false)); // anchor-M1',
    '        // anchor-M1: add padding removed',
  ]]);
});

test('M2 removing the del-row right padding turns alignment red', () => {
  redFor('M2', 'UT-407-V02', 'columns', [[
    '        right.push(emptyCell(path, hunkIndex, rowIndex, false)); // anchor-M2',
    '        // anchor-M2: del padding removed',
  ]]);
});

test('M3 inserting an unbalanced right row turns length equality red', () => {
  redFor('M3', 'UT-407-V02', 'columns', [[
    '  // anchor-M3: right/left balance\n  return { left, right };',
    '  right.push(emptyCell(path, 0, null, true)); // anchor-M3 mutated\n  return { left, right };',
  ]]);
});

test('M4 drifting context line numbers turns alignment red', () => {
  redFor('M4', 'UT-407-V02', 'columns', [[
    "        right.push(cell('context', lineOf(r.oldLine), lineOf(r.newLine), textOf(r.text), path, hunkIndex, rowIndex)); // anchor-M4",
    "        right.push(cell('context', lineOf(r.oldLine) + 1, lineOf(r.newLine), textOf(r.text), path, hunkIndex, rowIndex)); // anchor-M4",
  ]]);
});

test('M5 accepting an out-of-bounds path turns path rejection red', () => {
  redFor('M5', 'UT-407-V05', 'columns', [[
    '  // anchor-M5: exact membership in review.files is the only path authority.\n  if (!isSafeSelectionPath(path) || !files.some((f) => f?.path === path)) {',
    '  // anchor-M5: exact membership in review.files is the only path authority.\n  if (false) {',
  ]]);
});

test('M6 making the banner adoptable turns default-not-adopted red', () => {
  redFor('M6', 'UT-407-V07', 'columns', [[
    '  adoptionControls: false,',
    '  adoptionControls: true,',
  ]]);
});

test('M7 digest that ignores column content turns reproducibility red', () => {
  redFor('M7', 'UT-407-V08', 'columns', [[
    '    digest: sha256Hex(new TextEncoder().encode(canonicalJson(viewWithoutDigest))), // anchor-M7',
    '    digest: sha256Hex(new TextEncoder().encode(canonicalJson({ banner: viewWithoutDigest.banner }))), // anchor-M7',
  ]]);
});

test('M8 dropping evidence refs turns aggregation red', () => {
  redFor('M8', 'UT-407-V06', 'columns', [[
    '  const evidenceRefs = collectEvidenceRefs(review, selectedFile); // anchor-M8',
    '  const evidenceRefs = Object.freeze([]); // anchor-M8',
  ]]);
});

test('M9 dropping impacted tests turns aggregation red', () => {
  redFor('M9', 'UT-407-V06', 'columns', [[
    '  const impactedTests = collectImpactedTests(review, selectedFile); // anchor-M9',
    '  const impactedTests = Object.freeze([]); // anchor-M9',
  ]]);
});

test('M10 rendering an adoption button turns component static guard red', () => {
  redFor('M10', 'UT-407-V09', 'panel', [[
    '        {view.banner.label}\n      </div>',
    '        {view.banner.label}\n        <button type="button" onClick={() => {}}>采纳</button>\n      </div>',
  ]]);
});
