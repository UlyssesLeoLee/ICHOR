#!/usr/bin/env node
/**
 * ATS-205 WAL concurrency fix -- deterministic red/green negative control.
 *
 * The injected defect removes ONLY the fallback that accepts a benign
 * READONLY when the file is already in WAL mode. A fake handle whose write
 * pragma throws that exact error is passed to both modules: the original
 * must return, the mutant must throw. A non-WAL file must still throw in
 * the original, proving the fallback is narrow rather than a blanket pass.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const sqliteDir = path.join(repo, 'server', 'sqlite');
const originalPath = path.join(sqliteDir, 'db.mjs');
const mutantPath = path.join(sqliteDir, '.db-wal-neg-control.mjs');
const source = fs.readFileSync(originalPath, 'utf8');
const needle = 'if (isWalRaceError(err) && readJournalModeAfterRace(file) === \'wal\') return;';
if (!source.includes(needle)) throw new Error('mutation anchor not found in db.mjs');
fs.writeFileSync(mutantPath, source.replace(needle, 'if (false) return;'), 'utf8');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats205-wal-neg-'));
const walFile = path.join(dir, 'wal.db');
const nonWalFile = path.join(dir, 'plain.db');
const fakeLoser = () => ({
  exec(sql) {
    if (sql === 'PRAGMA journal_mode = WAL') throw new Error('attempt to write a readonly database');
  },
});

let original, mutant, result;
try {
  const originalMod = await import(pathToFileURL(originalPath).href + `?v=${Date.now()}a`);
  const mutantMod = await import(pathToFileURL(mutantPath).href + `?v=${Date.now()}b`);
  original = originalMod.ensureWalMode;
  mutant = mutantMod.ensureWalMode;

  // A real WAL file, created by the unmodified opener.
  const db = originalMod.openDatabase(walFile);
  originalMod.closeDatabase(db);
  fs.writeFileSync(nonWalFile, 'not-a-sqlite-db');

  let mutantThrew = false;
  try { mutant(fakeLoser(), walFile); } catch { mutantThrew = true; }
  let originalPassed = false;
  try { original(fakeLoser(), walFile); originalPassed = true; } catch { /* red */ }
  let nonWalRefused = false;
  try { original(fakeLoser(), nonWalFile); } catch { nonWalRefused = true; }

  result = mutantThrew && originalPassed && nonWalRefused;
  console.log(`mutant (fallback removed) throws on WAL race : ${mutantThrew}`);
  console.log(`original accepts the same benign WAL race  : ${originalPassed}`);
  console.log(`original still refuses a non-WAL file      : ${nonWalRefused}`);
  console.log(`RESULT: ${result ? 'OK -- mutant RED, original GREEN, non-WAL refused' : 'MISMATCH'}`);
} finally {
  try { fs.unlinkSync(mutantPath); } catch { /* already gone */ }
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
process.exitCode = result ? 0 : 1;
