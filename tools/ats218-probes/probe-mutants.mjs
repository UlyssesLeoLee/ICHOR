#!/usr/bin/env node
/**
 * ATS-218 -- the MUTATION NEGATIVE CONTROLS.
 *
 * Each mutant injects ONE defect into a SCRATCH COPY of the tree (the
 * worktree is never touched) and runs the test file that must catch it.
 * The contract: every mutant must turn its test RED, and the pristine copy
 * must be GREEN. Both outcomes are printed and logged -- a negative control
 * that only records the red half proves nothing about the green half.
 *
 * Mutants:
 *   M1  pruneStoreProtected drops the reference protection
 *   M2  verifyBackup skips the SHA-256 comparison
 *   M3  restoreBackup skips the target lock check
 *   M4  createBackup commits non-atomically before the commit point
 *   M5  verifyStoreIntegrity ignores a tampered blob
 *   M6  the cleaner deletes the audit trail (events.jsonl)
 *
 * Usage: node tools/ats218-probes/probe-mutants.mjs
 * Exit 0 iff every mutant is red AND the pristine tree is green.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const MUTANTS = [
  {
    id: 'M1',
    desc: 'pruneStoreProtected drops the reference protection (a referenced blob with one link is silently deleted)',
    file: 'server/evidence/retention.mjs',
    find: 'const pruned = pruneStore(storeDir, (digest) => referenced.has(digest));',
    replace: 'const pruned = pruneStore(storeDir, null);',
    test: 'tests/ats218-retention.test.mjs',
  },
  {
    id: 'M2',
    desc: 'verifyBackup skips the SHA-256 comparison (a tampered backup passes)',
    file: 'server/evidence/backup.mjs',
    find: 'if (actual !== entry.sha256) {',
    replace: 'if (false) {',
    test: 'tests/ats218-backup.test.mjs',
  },
  {
    id: 'M3',
    desc: 'restoreBackup skips the target lock check (an active data directory is overwritten)',
    file: 'server/evidence/backup.mjs',
    find: 'if (holder) {',
    replace: 'if (false) {',
    test: 'tests/ats218-backup.test.mjs',
  },
  {
    id: 'M4',
    desc: 'createBackup commits non-atomically before the commit point (an interruption leaves a usable-looking backup)',
    file: 'server/evidence/backup.mjs',
    find: 'if (onBeforeCommit) onBeforeCommit();',
    replace: "fs.cpSync(tmp, path.join(out, BACKUP_DIR_PREFIX + 'premature'), { recursive: true }); if (onBeforeCommit) onBeforeCommit();",
    test: 'tests/ats218-backup.test.mjs',
  },
  {
    id: 'M5',
    desc: 'verifyStoreIntegrity ignores a tampered blob (the store tamper is not detected)',
    file: 'server/evidence/retention.mjs',
    find: 'if (actual !== item.name) {',
    replace: 'if (false) {',
    test: 'tests/ats218-retention.test.mjs',
  },
  {
    id: 'M6',
    desc: 'the cleaner deletes the audit trail (events.jsonl is treated as evidence)',
    file: 'server/evidence/manifest.mjs',
    find: "export const RECORD_FILENAMES = Object.freeze(['events.jsonl', 'stdout.log']);",
    replace: "export const RECORD_FILENAMES = Object.freeze(['stdout.log']);",
    test: 'tests/ats218-retention.test.mjs',
  },
];

const PRISTINE_TESTS = [
  'tests/ats218-backup.test.mjs',
  'tests/ats218-retention.test.mjs',
  'tests/ats218-cli.test.mjs',
  'tests/ats218-bridge.test.mjs',
];

/** Copies the shipped tree subset the tests need into a scratch directory. */
function copyTree(dest) {
  for (const sub of ['server', 'tools', 'tests']) {
    fs.cpSync(path.join(root, sub), path.join(dest, sub), { recursive: true });
  }
  // The Bridge imports the shared quality module from the portable UI.
  fs.cpSync(path.join(root, 'apps', 'studio', 'public'), path.join(dest, 'apps', 'studio', 'public'), { recursive: true });
  fs.copyFileSync(path.join(root, 'package.json'), path.join(dest, 'package.json'));
}

function runTests(cwd, files) {
  const r = spawnSync(process.execPath, ['--test', ...files], { cwd, encoding: 'utf8', timeout: 600000 });
  const out = (r.stdout ?? '') + (r.stderr ?? '');
  const pass = Number(out.match(/^# pass (\d+)$/m)?.[1] ?? 0);
  const fail = Number(out.match(/^# fail (\d+)$/m)?.[1] ?? 0);
  return { status: r.status, pass, fail, out };
}

console.log('=== ATS-218 mutation negative controls ===');
console.log(`repo root : ${root}`);
console.log(`node      : ${process.version}`);
console.log('');

let bad = 0;
let redCount = 0;
for (const m of MUTANTS) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), `ats218-mutant-${m.id}-`));
  try {
    copyTree(scratch);
    const file = path.join(scratch, m.file);
    const source = fs.readFileSync(file, 'utf8');
    const count = source.split(m.find).length - 1;
    if (count !== 1) {
      console.log(`${m.id}: ERROR -- the injection anchor occurs ${count} times in ${m.file} (expected 1)`);
      bad += 1;
      continue;
    }
    fs.writeFileSync(file, source.replace(m.find, m.replace), 'utf8');
    const result = runTests(scratch, [m.test]);
    const red = result.status !== 0 && result.fail > 0;
    console.log(`${m.id}: ${red ? 'RED' : 'GREEN'} (expected RED) -- ${m.desc}`);
    console.log(`    test ${m.test}: pass ${result.pass}, fail ${result.fail}, exit ${result.status}`);
    if (!red) {
      console.log(`    DEFECT: the mutant survived -- the test does not catch this defect`);
      bad += 1;
    } else {
      redCount += 1;
    }
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

// The pristine half: the unmutated tree must be green.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'ats218-pristine-'));
let pristinePass = 0;
let pristineFail = 0;
try {
  copyTree(scratch);
  const result = runTests(scratch, PRISTINE_TESTS);
  pristinePass = result.pass;
  pristineFail = result.fail;
  const green = result.status === 0 && result.fail === 0;
  console.log(`PRISTINE: ${green ? 'GREEN' : 'RED'} (expected GREEN) -- pass ${result.pass}, fail ${result.fail}, exit ${result.status}`);
  if (!green) {
    console.log(result.out.split('\n').filter((l) => l.startsWith('not ok')).join('\n'));
    bad += 1;
  }
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}

console.log('');
console.log(`mutants red: ${redCount} / ${MUTANTS.length}`);
console.log(`pristine green: pass ${pristinePass} fail ${pristineFail}`);
if (bad) {
  console.log('RESULT: FAIL');
  process.exit(1);
}
console.log('RESULT: OK');
process.exit(0);