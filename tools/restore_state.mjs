#!/usr/bin/env node
/**
 * ATS-218 -- the DATA DIRECTORY RESTORE command line tool.
 *
 * A thin shell over `server/evidence/backup.mjs`. The design is
 * `docs/41-ATS218-BACKUP-RESTORE.md` §5; the properties that matter here:
 *
 *   * the manifest and EVERY SHA-256 are verified before a single byte is
 *     written (`--dry-run` stops after the plan);
 *   * a partial, tampered, ambiguous or interrupted backup is refused, and
 *     the offending file is NAMED;
 *   * an isolated directory is the normal target; a non-empty target needs
 *     `--replace`, which moves the old directory aside (never deletes it);
 *   * a target held by a live Bridge is refused (exit 3) -- the active data
 *     directory is never overwritten.
 *
 * Usage:
 *   node tools/restore_state.mjs --backup <dir> --target <dir> [--dry-run] [--replace]
 *
 * Exit codes:
 *   0  the restore succeeded (or the dry-run plan was printed)
 *   1  the restore was refused or failed (problems are named per file)
 *   2  the usage is wrong
 *   3  the target is held by a running Bridge -- the restore was refused
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { restoreBackup } from '../server/evidence/backup.mjs';

const USAGE = `usage: node tools/restore_state.mjs --backup <dir> --target <dir> [--dry-run] [--replace]

  --backup <dir>  a committed backup directory, or a parent holding exactly one
  --target <dir>  the directory to restore into (absent or empty by default)
  --dry-run       verify every digest and print the plan; write nothing
  --replace       move a non-empty target aside to <target>.pre-restore-* first
  --help          this text
`;

function parseArgs(argv) {
  const out = { backupDir: null, targetDir: null, dryRun: false, replace: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--backup') { out.backupDir = argv[++i]; continue; }
    if (a === '--target') { out.targetDir = argv[++i]; continue; }
    if (a === '--dry-run') { out.dryRun = true; continue; }
    if (a === '--replace') { out.replace = true; continue; }
    if (a === '--help' || a === '-h') { out.help = true; continue; }
    const e = new Error(`unknown argument: ${a}`);
    e.code = 'UNKNOWN_ARGUMENT';
    throw e;
  }
  return out;
}

function main(argv) {
  let args;
  try { args = parseArgs(argv); }
  catch (e) {
    console.error(e.message);
    console.error(USAGE);
    return 2;
  }
  if (args.help) { console.log(USAGE); return 0; }
  if (!args.backupDir || !args.targetDir) {
    console.error('both --backup <dir> and --target <dir> are required');
    console.error(USAGE);
    return 2;
  }
  try {
    const result = restoreBackup({
      backupDir: args.backupDir,
      targetDir: args.targetDir,
      dryRun: args.dryRun,
      replace: args.replace,
    });
    console.log(`backup   : ${path.resolve(args.backupDir)}`);
    console.log(`target   : ${result.targetDir}`);
    console.log(`files    : ${result.files}`);
    console.log(`bytes    : ${result.bytes}`);
    console.log(`runs     : ${result.runs}`);
    console.log(`mode     : ${result.dryRun ? 'dry-run (nothing was written)' : (result.replace ? 'replace' : 'restore')}`);
    if (result.aside) console.log(`aside    : ${result.aside}`);
    return 0;
  } catch (e) {
    if (e.code === 'RESTORE_TARGET_BUSY') {
      console.error(`refusing to restore: the target is held by a running Bridge (pid ${e.holder?.pid ?? 'unknown'}). Stop the Bridge first, or restore to an isolated directory.`);
      return 3;
    }
    console.error(`the restore FAILED: ${e.message}`);
    for (const p of e.problems ?? []) {
      const detail = p.expected !== undefined ? ` (expected ${p.expected}, actual ${p.actual})` : (p.reason ? ` (${p.reason})` : '');
      console.error(`  ${p.kind}: ${p.file}${detail}`);
    }
    for (const c of e.candidates ?? []) console.error(`  candidate: ${c}`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}

export { main, parseArgs };