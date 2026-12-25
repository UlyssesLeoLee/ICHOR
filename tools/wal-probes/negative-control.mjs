#!/usr/bin/env node
/**
 * ATS-205 WAL concurrency fix -- real concurrent red/green negative control.
 *
 * Everything happens in a fresh directory under `os.tmpdir()`: the whole
 * `server/sqlite/` directory is copied there (so the repository tree never
 * holds a mutant or a temporary file), real databases are created, and child
 * processes contend on them:
 *
 *   scenario "open-fault" -- six synchronized children open a real WAL
 *       database (plus one injected non-idempotent migration step, same shape
 *       as UT-SQL-031). One injected failure carries SQLite's REAL
 *       "attempt to write a readonly database" error message (harvested from
 *       a genuinely read-only file) at the `PRAGMA journal_mode = WAL` line.
 *       This makes the Windows WAL-switch READONLY race deterministic without
 *       faking a database handle: the file on disk is writable and already
 *       in WAL mode, so a correct fix must retry and succeed.
 *   scenario "tx-fault" -- ten synchronized children open a pre-opened real
 *       WAL database and run `withTransaction()`; one injected failure
 *       carries SQLite's REAL "attempt to write a readonly database" error
 *       message at the `BEGIN IMMEDIATE` line, so the deterministic red/green
 *       pair proves `beginImmediate()` retries and reopens the poisoned
 *       handle while a bypassed BEGIN fails immediately.
 *
 * Variants:
 *   clean    -- unmodified module: both scenarios GREEN.
 *   mutant-a -- `ensureWalMode()`'s confirmed-WAL-race branch disabled:
 *               open-fault is RED (the READONLY error is marked non-retryable).
 *   mutant-b -- `withTransaction()` bypasses the retried `beginImmediate()`:
 *               tx is RED under the real BEGIN IMMEDIATE race.
 *
 * A genuinely read-only non-WAL database is also checked against the clean
 * copy: it must be refused at once with SQLite's original readonly error.
 *
 * Source copies are deleted in `finally`; only the summary is printed.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const sqliteDir = path.join(repo, 'server', 'sqlite');
const dbSource = fs.readFileSync(path.join(sqliteDir, 'db.mjs'), 'utf8');

const FALLBACK_LINE = 'if (confirmedWalRace) throw err;';
const BEGIN_CALL_LINE = '  beginImmediate(db);';
const WAL_PRAGMA_LINE = "    db.exec('PRAGMA journal_mode = WAL');";
const BEGIN_IMMEDIATE_LINE = "db.exec('BEGIN IMMEDIATE');";
const FAULT_LINE = `    if (process.env.ATS_WAL_FAULT_MSG && process.env.ATS_WAL_FAULT_ONCE !== '1') {
      process.env.ATS_WAL_FAULT_ONCE = '1';
      throw new Error(process.env.ATS_WAL_FAULT_MSG);
    }
`;
const BEGIN_FAULT_LINE = `      if (process.env.ATS_WAL_FAULT_MSG && process.env.ATS_WAL_FAULT_ONCE !== '1') {
        process.env.ATS_WAL_FAULT_ONCE = '1';
        throw new Error(process.env.ATS_WAL_FAULT_MSG);
      }
`;
if (!dbSource.includes(FALLBACK_LINE)) throw new Error('mutation anchor not found: ensureWalMode race branch');
if (!dbSource.includes(BEGIN_CALL_LINE)) throw new Error('mutation anchor not found: withTransaction beginImmediate call');
if (dbSource.split(WAL_PRAGMA_LINE).length !== 2) throw new Error('mutation anchor not unique: WAL pragma');
if (dbSource.split(BEGIN_IMMEDIATE_LINE).length !== 2) throw new Error('mutation anchor not unique: BEGIN IMMEDIATE');

const OPENERS = 6;
const TX_CHILDREN = 10;
const START_DELAY_MS = 800;
const CLEAN_ROUNDS = 2;
const MUTANT_MAX_ROUNDS = 5;

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ats205-wal-neg-'));
let exitCode = 1;

function copyVariant(name, mutate) {
  const variantDir = path.join(root, name);
  const modDir = path.join(variantDir, 'sqlite');
  fs.mkdirSync(variantDir, { recursive: true });
  fs.cpSync(sqliteDir, modDir, { recursive: true });
  if (mutate) {
    const before = fs.readFileSync(path.join(modDir, 'db.mjs'), 'utf8');
    const after = mutate(before);
    if (after === before) throw new Error(`mutation for ${name} made no change`);
    fs.writeFileSync(path.join(modDir, 'db.mjs'), after, 'utf8');
  }
  return { variantDir, modDir };
}

function writeChild(variant) {
  const dbUrl = pathToFileURL(path.join(variant.modDir, 'db.mjs')).href;
  const schemaUrl = pathToFileURL(path.join(variant.modDir, 'schema.mjs')).href;
  const child = path.join(variant.variantDir, 'child.mjs');
  fs.writeFileSync(child, `
import { MIGRATIONS } from ${JSON.stringify(schemaUrl)};
import { openDatabase, closeDatabase, withTransaction } from ${JSON.stringify(dbUrl)};
MIGRATIONS.push({
  version: 3, name: 'add-col', tables: {},
  up: ['ALTER TABLE runs ADD COLUMN probe_col TEXT'],
  down: ['ALTER TABLE runs DROP COLUMN probe_col'],
});
const [file, go] = process.argv.slice(2);
while (Date.now() < Number(go)) { /* spin until the common start time */ }
try {
  const db = openDatabase(file);
  try {
    withTransaction(db, (d) => { d.prepare('SELECT 1').get(); });
  } finally {
    closeDatabase(db);
  }
  console.log('OK');
} catch (e) {
  console.log('FAIL ' + e.message);
}
`, 'utf8');
  return child;
}

async function spawnRound(variant, roles, faultMessage = '') {
  const dbPath = path.join(variant.variantDir, `metadata-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
  const dbUrl = pathToFileURL(path.join(variant.modDir, 'db.mjs')).href;
  const mod = await import(dbUrl);
  // Pre-opening once makes the file a real WAL database before children race.
  mod.closeDatabase(mod.openDatabase(dbPath));

  const child = writeChild(variant);
  const go = Date.now() + START_DELAY_MS;
  const results = await Promise.all(roles.map((role) => new Promise((resolve) => {
    const env = { ...process.env };
    if (faultMessage) {
      env.ATS_WAL_FAULT_MSG = faultMessage;
      delete env.ATS_WAL_FAULT_ONCE;
    }
    const c = spawn(process.execPath, [child, dbPath, role, String(go)], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    });
    let out = '';
    let err = '';
    c.stdout.on('data', (d) => { out += d.toString(); });
    c.stderr.on('data', (d) => { err += d.toString(); });
    c.on('close', () => resolve(out.trim() || `NO-OUTPUT ${err.trim()}`));
  })));
  const failures = results.filter((r) => r !== 'OK');
  return { total: roles.length, failures };
}

function summarizeRound(res) {
  if (res.failures.length === 0) return `GREEN (${res.total}/${res.total} OK)`;
  const uniq = [...new Set(res.failures)];
  return `RED ${res.failures.length}/${res.total} failed: ${uniq.slice(0, 3).join(' | ')}`;
}

/** Harvest SQLite's real READONLY error message from a genuinely read-only file. */
async function harvestReadonlyMessage() {
  const sqlite = await import('node:sqlite');
  const file = path.join(root, 'msg-source.db');
  const raw = new sqlite.DatabaseSync(file);
  raw.exec('CREATE TABLE note(x TEXT)');
  raw.close();
  fs.chmodSync(file, 0o444);
  let message = '';
  try {
    const probe = new sqlite.DatabaseSync(file);
    probe.exec('PRAGMA journal_mode = WAL');
    probe.close();
  } catch (e) {
    message = String(e.message);
  } finally {
    fs.chmodSync(file, 0o666);
  }
  if (!/readonly/i.test(message)) {
    throw new Error(`could not harvest a real SQLite READONLY message: ${message || 'no error'}`);
  }
  return message;
}

const openRoles = Array(OPENERS).fill('open');
const txRoles = Array(TX_CHILDREN).fill('tx');

try {
  const readonlyMessage = await harvestReadonlyMessage();
  console.log(`[harvest] real SQLite READONLY error: ${readonlyMessage}`);

  const injectOpenFault = (src) => src.replace(WAL_PRAGMA_LINE, FAULT_LINE + WAL_PRAGMA_LINE);
  // Replace the LAST BEGIN: in mutant-b the unused beginImmediate() still
  // contains the first one, while withTransaction holds the second.
  const injectTxFault = (src) => {
    const at = src.lastIndexOf(BEGIN_IMMEDIATE_LINE);
    return src.slice(0, at) + BEGIN_FAULT_LINE + src.slice(at);
  };
  const mutateA = (src) => injectOpenFault(src.replace(FALLBACK_LINE, 'if (false) throw err; /* mutant: race branch removed */'));
  const mutateB = (src) => injectTxFault(src.replace(BEGIN_CALL_LINE, "  db.exec('BEGIN IMMEDIATE'); /* mutant: retry removed */"));

  const clean = copyVariant('clean', null);
  const cleanInject = copyVariant('clean-inject', (src) => injectTxFault(injectOpenFault(src)));
  const mutantA = copyVariant('mutant-a', mutateA);
  const mutantB = copyVariant('mutant-b', mutateB);

  // 1. Clean copy must be GREEN in both scenarios.
  let cleanGreen = true;
  for (let r = 1; r <= CLEAN_ROUNDS; r++) {
    const openRes = await spawnRound(cleanInject, openRoles, readonlyMessage);
    if (openRes.failures.length) cleanGreen = false;
    console.log(`[clean] open-fault round ${r}: ${summarizeRound(openRes)}`);

    const txRes = await spawnRound(cleanInject, txRoles, readonlyMessage);
    if (txRes.failures.length) cleanGreen = false;
    console.log(`[clean] tx-fault round ${r}: ${summarizeRound(txRes)}`);
  }

  // 2. Mutant A (ensureWalMode race branch removed) must be RED with READONLY.
  let mutantARed = false;
  for (let r = 1; r <= MUTANT_MAX_ROUNDS && !mutantARed; r++) {
    const res = await spawnRound(mutantA, openRoles, readonlyMessage);
    if (res.failures.some((f) => /readonly/i.test(f))) mutantARed = true;
    console.log(`[mutant-a: ensureWalMode race branch removed] open round ${r}: ${summarizeRound(res)}`);
  }

  // 3. Mutant B (withTransaction BEGIN retry bypassed) must be RED under the
  //    real pre-opened BEGIN IMMEDIATE race (no fault injection).
  let mutantBRed = false;
  for (let r = 1; r <= MUTANT_MAX_ROUNDS && !mutantBRed; r++) {
    const res = await spawnRound(mutantB, txRoles, readonlyMessage);
    if (res.failures.some((f) => /readonly/i.test(f))) mutantBRed = true;
    console.log(`[mutant-b: withTransaction BEGIN retry removed] tx round ${r}: ${summarizeRound(res)}`);
  }

  // 4. The clean copy still refuses a genuinely read-only non-WAL database
  //    at once, preserving SQLite's original error message.
  let readonlyOk = false;
  let readonlyNote = '';
  let readonlyFile = null;
  try {
    const sqlite = await import('node:sqlite');
    const cleanMod = await import(pathToFileURL(path.join(clean.modDir, 'db.mjs')).href);
    readonlyFile = path.join(root, 'readonly.db');
    const raw = new sqlite.DatabaseSync(readonlyFile);
    raw.exec('CREATE TABLE note(x TEXT)');
    raw.close();
    fs.chmodSync(readonlyFile, 0o444);
    let writable = true;
    try { fs.accessSync(readonlyFile, fs.constants.W_OK); } catch { writable = false; }
    if (writable) {
      readonlyOk = true;
      readonlyNote = 'SKIPPED (permissions are not enforced for this user)';
    } else {
      const started = Date.now();
      let caught = null;
      try {
        cleanMod.closeDatabase(cleanMod.openDatabase(readonlyFile));
      } catch (e) {
        caught = e;
      }
      const ms = Date.now() - started;
      readonlyOk = Boolean(caught) && /readonly/i.test(String(caught.message)) && ms < 1500;
      readonlyNote = caught
        ? `${readonlyOk ? 'REFUSED' : 'UNEXPECTED'} in ${ms}ms: ${caught.message}`
        : 'ACCEPTED (bad)';
    }
  } finally {
    if (readonlyFile) {
      try { fs.chmodSync(readonlyFile, 0o666); } catch { /* already gone */ }
    }
  }
  console.log(`[clean] read-only non-WAL database: ${readonlyNote}`);

  const ok = cleanGreen && mutantARed && mutantBRed && readonlyOk;
  console.log(`RESULT: ${ok ? 'OK -- clean GREEN, mutant-a RED, mutant-b RED, read-only refused fast' : 'MISMATCH'}`);
  exitCode = ok ? 0 : 1;
} finally {
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch { /* best-effort cleanup of os.tmpdir() */ }
}
process.exitCode = exitCode;
