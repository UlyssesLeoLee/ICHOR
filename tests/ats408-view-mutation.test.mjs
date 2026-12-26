/**
 * ATS-408 泳道 B -- injected-defect negative controls (red/green in pairs).
 *
 * Run: node --test tests/ats408-view-mutation.test.mjs
 *
 * The GREEN baseline runs the unmutated UT; then each mutation is applied to a
 * scratch copy of view.mjs / ApprovalPanel.tsx under os.tmpdir() and MUST turn
 * the NAMED assertion RED. The real worktree is never modified.
 *
 * Windows `core.autocrlf=true` checks sources out with CRLF; the scratch copy
 * and all mutation anchors are normalised to LF before matching.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const VIEW = 'apps/studio/app/components/approval/view.mjs';
const PANEL = 'apps/studio/app/components/approval/ApprovalPanel.tsx';
const UT = 'tests/ats408-view.test.mjs';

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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats408-view-mut-'));
  try {
    const viewCopy = path.join(dir, VIEW);
    const panelCopy = path.join(dir, PANEL);
    const utCopy = path.join(dir, UT);
    for (const p of [viewCopy, panelCopy, utCopy]) fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.copyFileSync(path.join(ROOT, VIEW), viewCopy);
    fs.copyFileSync(path.join(ROOT, PANEL), panelCopy);
    fs.copyFileSync(path.join(ROOT, UT), utCopy);
    const editTarget = target === 'view' ? viewCopy : panelCopy;
    // Normalise the scratch copy to LF so anchors are deterministic under both
    // autocrlf=true (CRLF worktree) and LF-only worktrees/git config.
    let text = fs.readFileSync(editTarget, 'utf8').replace(/\r\n/g, '\n');
    for (const [from, to] of pairs) {
      const anchor = String(from).replace(/\r\n/g, '\n');
      const replacement = String(to).replace(/\r\n/g, '\n');
      assert.ok(text.includes(anchor), `mutation anchor not found in ${target}: ${anchor.slice(0, 120)}`);
      text = text.replace(anchor, replacement);
    }
    fs.writeFileSync(editTarget, text, 'utf8');
    return runUt(utCopy, { ATS408_VIEW_PATH: viewCopy, ATS408_PANEL_PATH: panelCopy });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function redFor(id, expectedTitle, target, pairs) {
  const r = mutatedRun(target, pairs);
  assert.notEqual(r.code, 0, `${id}: mutated tree unexpectedly passed`);
  const failingLines = r.out.split(/\r?\n/).filter((l) => /^not ok /.test(l));
  assert.ok(failingLines.length > 0, `${id}: no failing test in output`);
  assert.ok(failingLines.some((l) => l.includes(expectedTitle)),
    `${id}: expected ${expectedTitle} to fail, got:\n${failingLines.join('\n')}\n${r.out.slice(0, 1200)}`);
  assert.match(r.out, /# fail [1-9]\d*/, `${id}: missing # fail count`);
}

test('GREEN: unmutated view model and component source pass all assertions', () => {
  const r = runUt(path.join(ROOT, UT));
  assert.equal(r.code, 0, `unmutated tree failed:\n${r.out.slice(0, 3000)}`);
  assert.match(r.out, /# tests 11/);
  assert.match(r.out, /# pass 11/);
  assert.match(r.out, /# fail 0/);
});

test('M1 dropping the last timeline event turns projection red', () => {
  redFor('M1', 'UT-408-V02', 'view', [[
    '  return Object.freeze(out); // anchor-M1',
    '  return Object.freeze(out.slice(0, -1)); // anchor-M1',
  ]]);
});

test('M2 displaying failed/blocked as passed turns labels red', () => {
  redFor('M2', 'UT-408-V03', 'view', [[
    '  const name = STEP_NAMES[phase] ?? \'步骤\'; // anchor-M2: outcome label priority\n'
    + '  if (isBlocked) return `${name}阻断`;\n'
    + '  if (isFailed) return `${name}失败`;',
    '  const name = STEP_NAMES[phase] ?? \'步骤\'; // anchor-M2: outcome label priority\n'
    + '  if (isBlocked || isFailed) return `${name}通过`;',
  ]]);
});

test('M3 putting merge in the action whitelist turns human-only gate red', () => {
  redFor('M3', 'UT-408-V04', 'view', [[
    '  return Object.freeze(actions.filter((a) => !FORBIDDEN_ACTIONS.includes(a))); // anchor-M3',
    '  return Object.freeze([...actions, \'merge\']); // anchor-M3',
  ]]);
});

test('M4 removing the human gate lets AI approve and turns whitelist red', () => {
  redFor('M4', 'UT-408-V04', 'view', [[
    '  if (!isHumanActor(actor)) return Object.freeze(actions); // anchor-M4',
    '  if (false) return Object.freeze(actions); // anchor-M4',
  ]]);
});

test('M5 making the banner mergeable turns human-only banner red', () => {
  redFor('M5', 'UT-408-V06', 'view', [[
    '  mergePerformed: false,',
    '  mergePerformed: true,',
  ]]);
});

test('M6 claiming a performed merge in closed handoff turns summary red', () => {
  redFor('M6', 'UT-408-V07', 'view', [[
    '    ? Object.freeze({ ...normalizeHandoff(session?.handoff), mergeAction: HUMAN_ONLY_MERGE_ACTION }) // anchor-M6',
    '    ? Object.freeze({ ...normalizeHandoff(session?.handoff), mergeAction: \'merged to main; performed by AI\' }) // anchor-M6',
  ]]);
});

test('M7 digest ignoring content turns reproducibility red', () => {
  redFor('M7', 'UT-408-V08', 'view', [[
    '    digest: sha256Hex(new TextEncoder().encode(canonicalJson(viewWithoutDigest))), // anchor-M7',
    '    digest: sha256Hex(new TextEncoder().encode(canonicalJson({ banner: viewWithoutDigest.banner }))), // anchor-M7',
  ]]);
});

test('M8 discarding the event reference turns selectEvent red', () => {
  redFor('M8', 'UT-408-V09', 'view', [[
    '  return timeline.find((item) => item?.seq === seq);',
    '  return null; // anchor-M8 mutated',
  ]]);
});

test('M9 rendering a merge button turns component static guard red', () => {
  redFor('M9', 'UT-408-V10', 'panel', [[
    '        <span>{view.banner.label}</span>\n      </div>',
    '        <span>{view.banner.label}</span>\n'
    + '        <button type="button" onClick={() => {}}>合并</button>\n      </div>',
  ]]);
});
