#!/usr/bin/env node
/**
 * ATS-218 -- the DATA DIRECTORY BACKUP command line tool.
 *
 * A thin shell over `server/evidence/backup.mjs` `createBackup`. The design
 * is `docs/41-ATS218-BACKUP-RESTORE.md`; the properties that matter here:
 *
 *   * the single-instance lock is held for the whole snapshot (a running
 *     Bridge refuses the backup, exit 3);
 *   * the manifest carries the SHA-256 of every COPIED file;
 *   * the atomic rename is the commit point -- an interrupted backup leaves
 *     only a `.backup-tmp-*` tree, which restore refuses;
 *   * the output carries paths, counts, bytes and digests ONLY: no file
 *     content, and therefore no secret, ever reaches the log.
 *
 * Usage:
 *   node tools/backup_state.mjs --data-dir <dir> --out <destDir>
 *
 * Exit codes:
 *   0  the backup was committed
 *   1  the backup failed (the reason is on stderr; files are named)
 *   2  the usage is wrong
 *   3  a Bridge holds the data directory -- the backup was refused
 */
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBackup } from '../server/evidence/backup.mjs';

const USAGE = `usage: node tools/backup_state.mjs --out <destDir> [--data-dir <dir>]

  --data-dir <dir>  the data directory (default: $ATS_DATA_DIR or ~/.ai-test-studio)
  --out <dir>       where the committed backup directory is created (required)
  --help            this text
`;

function parseArgs(argv) {
  const out = { dataDir: null, outDir: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--data-dir') { out.dataDir = argv[++i]; continue; }
    if (a === '--out') { out.outDir = argv[++i]; continue; }
    if (a === '--help' || a === '-h') { out.help = true; continue; }
    const e = new Error(`unknown argument: ${a}`);
    e.code = 'UNKNOWN_ARGUMENT';
    throw e;
  }
  return out;
}

function defaultDataDir() {
  return process.env.ATS_DATA_DIR
    ? path.resolve(process.env.ATS_DATA_DIR)
    : path.join(os.homedir(), '.ai-test-studio');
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
  if (!args.outDir) {
    console.error('the backup destination is required: --out <dir>');
    console.error(USAGE);
    return 2;
  }
  const dataDir = args.dataDir ? path.resolve(args.dataDir) : defaultDataDir();
  try {
    const result = createBackup({ dataDir, outDir: args.outDir });
    console.log(`data dir : ${dataDir}`);
    console.log(`backup   : ${result.backupDir}`);
    console.log(`files    : ${result.files}`);
    console.log(`bytes    : ${result.bytes}`);
    console.log(`runs     : ${result.manifest.source.runs}`);
    console.log(`sqlite   : ${result.manifest.sqlite.present ? (result.manifest.sqlite.checkpointed ? 'checkpointed' : 'copied as-is') : 'absent'}`);
    console.log(`links    : ${result.manifest.skippedLinks.length} skipped`);
    return 0;
  } catch (e) {
    if (e.code === 'BRIDGE_ALREADY_RUNNING') {
      console.error(`refusing to back up: a Bridge is running (pid ${e.holder?.pid ?? 'unknown'}). Stop the Bridge first, then run the backup again.`);
      return 3;
    }
    console.error(`the backup FAILED: ${e.message}`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}

export { main, parseArgs };