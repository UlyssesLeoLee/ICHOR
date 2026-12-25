/**
 * ATS-205 -- the SQLite database: WAL, transactions and version migration.
 *
 * WHAT THIS MODULE GUARANTEES
 * ---------------------------
 *
 *   * WAL journalling. The database runs in `journal_mode=WAL`, so a reader
 *     never blocks the writer and the writer never blocks a reader: the
 *     readers work on a snapshot while the writer appends to the WAL.
 *   * `busy_timeout`. A writer that finds the database locked WAITS instead
 *     of failing immediately, so two concurrent writers serialise instead of
 *     one of them losing its work. The wait is bounded, and the bound is a
 *     parameter so a caller can see how long it is willing to wait.
 *   * `synchronous=NORMAL`. With WAL this is the durability level that does
 *     not lose a committed transaction on a power cut; the WAL is not
 *     fsynced on every commit, but a transaction that was committed is
 *     never lost.
 *   * Transactions. A group of statements is applied with BEGIN IMMEDIATE /
 *     COMMIT, so either every statement of the group is visible or none is.
 *     A group that throws is rolled back and leaves the database exactly as
 *     it was.
 *   * The schema version lives INSIDE the database, so the code and the
 *     file cannot disagree about which schema is in use.
 *
 * The module does NOT depend on `node:sqlite` being available: the import is
 * lazy and `sqliteAvailable()` reports it. The bridge therefore still starts
 * on a Node build without the module (the JSON state file remains the
 * fallback), while the metadata layer is used wherever it exists.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { MIGRATIONS, latestVersion } from './schema.mjs';

/** The busy timeout: how long a blocked writer waits, in milliseconds. */
export const DEFAULT_BUSY_TIMEOUT_MS = 5000;

let sqliteModule = null;
let sqliteLoadFailed = false;

/**
 * Loads `node:sqlite`, or returns null when the running Node build does not
 * have it. The result is cached, including the negative one, so a missing
 * module is not re-imported on every call.
 */
export function loadSqlite() {
  if (sqliteModule || sqliteLoadFailed) return sqliteModule;
  try {
    // `node:sqlite` is a built-in; it is unflagged since Node 22.13. The
    // require is wrapped so that a build without the module degrades to the
    // JSON state file instead of failing to load the bridge at all.
    const req = createRequire(import.meta.url);
    sqliteModule = req('node:sqlite');
  } catch {
    sqliteLoadFailed = true;
    sqliteModule = null;
  }
  return sqliteModule;
}

/** True when the running Node build can open a SQLite database. */
export function sqliteAvailable() {
  return loadSqlite() !== null;
}

/**
 * Bounded retry policy for the Windows SQLite READONLY race.
 *
 * A concurrent opener can make a write statement report `attempt to write a
 * readonly database` even though the file is writable. The retry budget is
 * derived from the configured busy timeout: at most `busyTimeoutMs` is spent,
 * sleeping `RACE_RETRY_PAUSE_MS` between attempts, so the default budget is
 * at most 500 retries (~5 s). `busyTimeoutMs = 0` disables the retries.
 */
const RACE_RETRY_PAUSE_MS = 10;
const raceRetryPause = new Int32Array(new SharedArrayBuffer(4));

/** Errors confirmed as real read-only / non-WAL failures (never retried). */
const nonRetryableErrors = new WeakSet();

/** Per-handle connection settings captured so a reopen can restore them. */
const HANDLE_SETTINGS = new WeakMap();

function raceRetryBudget(busyTimeoutMs) {
  const budget = Number(busyTimeoutMs);
  if (!Number.isFinite(budget) || budget <= 0) return 0;
  return Math.floor(budget / RACE_RETRY_PAUSE_MS);
}

/** Marks an error object as confirmed non-retryable without mutating it. */
function markNonRetryable(err) {
  if (err && typeof err === 'object') nonRetryableErrors.add(err);
  return err;
}

/** Only a READONLY-class error can be the Windows lock race. */
const isReadonlyError = (err) => /readonly/i.test(String(err?.message ?? ''));
const isRetryableReadonly = (err) =>
  isReadonlyError(err) &&
  !(err && typeof err === 'object' && nonRetryableErrors.has(err));

/** A real file (not `:memory:`) that the process is allowed to write. */
function isFileWritable(file) {
  if (!file || file === ':memory:') return true;
  try { fs.accessSync(file, fs.constants.W_OK); return true; } catch { return false; }
}

function snapshotPragmas(db) {
  try {
    const busy = db.prepare('PRAGMA busy_timeout').get();
    const sync = db.prepare('PRAGMA synchronous').get();
    const fk = db.prepare('PRAGMA foreign_keys').get();
    return {
      busyTimeoutMs: Number(busy?.timeout ?? 0) | 0,
      synchronous: Number(sync?.synchronous ?? 2) | 0,
      foreignKeys: Number(fk?.foreign_keys ?? 0) ? 1 : 0,
    };
  } catch {
    return null;
  }
}

function handleSettings(db) {
  if (!db || typeof db !== 'object') return null;
  if (HANDLE_SETTINGS.has(db)) return HANDLE_SETTINGS.get(db);
  const snapshot = snapshotPragmas(db);
  if (snapshot) HANDLE_SETTINGS.set(db, snapshot);
  return snapshot;
}

/**
 * Reopens the SAME DatabaseSync object after the Windows READONLY race
 * poisoned its connection. On Windows a connection that hit the race keeps
 * reporting SQLITE_READONLY for later writes even after the lock is gone;
 * `close()` + `open()` gives the same JS object a fresh connection, and the
 * pragmas captured in `settings` restore its original behaviour.
 *
 * Returns false when the handle cannot be reopened safely (`:memory:`, no
 * settings snapshot, or a runtime without `location()`/`open()`).
 */
function reopenForRaceRetry(db, settings) {
  if (!settings) return false;
  if (typeof db.close !== 'function' || typeof db.open !== 'function' ||
      typeof db.location !== 'function') return false;
  let location = '';
  try { location = String(db.location() ?? ''); } catch { return false; }
  if (!location || location === ':memory:') return false;
  try {
    db.close();
    db.open();
  } catch {
    return false;
  }
  try {
    db.exec(`PRAGMA busy_timeout = ${settings.busyTimeoutMs}`);
    db.exec(`PRAGMA synchronous = ${settings.synchronous}`);
    db.exec(`PRAGMA foreign_keys = ${settings.foreignKeys ? 'ON' : 'OFF'}`);
  } catch {
    return false;
  }
  return true;
}

function readJournalModeAfterRace(file) {
  // Read through a SEPARATE handle: the handle whose write pragma hit the
  // lock can keep reporting that lock even after the winner released it.
  if (!file || file === ':memory:') return '';
  const sqlite = loadSqlite();
  let probe = null;
  try {
    probe = new sqlite.DatabaseSync(file);
    return String(probe.prepare('PRAGMA journal_mode').get()?.journal_mode ?? '').toLowerCase();
  } catch {
    return '';
  } finally {
    if (probe) { try { probe.close(); } catch { /* already closed */ } }
  }
}

/**
 * Switch an opened database to WAL, tolerating the Windows race where a
 * concurrent opener already won the exclusive journal-mode lock and this
 * process gets SQLITE_READONLY from the write pragma.
 *
 * The recovery is deliberately narrow: after a failed write we READ the
 * current journal mode through a SEPARATE handle. Only an actual `wal`
 * answer on a writable file confirms the race; that error is rethrown
 * unmarked so `openDatabase` retries with a FRESH handle (the handle that
 * lost the lock stays poisoned on Windows). A confirmed non-WAL answer or
 * an unwritable file marks the original error non-retryable and rethrows it
 * unchanged; an unreadable probe leaves the error unclassified so the same
 * bounded handle-level retry applies.
 *
 * @param {object} db an open DatabaseSync handle
 * @param {string} file the path `db` was opened on
 */
function ensureWalMode(db, file) {
  try {
    db.exec('PRAGMA journal_mode = WAL');
  } catch (err) {
    if (!isReadonlyError(err)) throw err;
    // A concurrent winner may already have switched the file to WAL while
    // this handle lost the lock. Only that exact case is benign.
    const mode = readJournalModeAfterRace(file);
    const confirmedWalRace = mode === 'wal' && isFileWritable(file);
    // The handle that lost the WAL-switch lock is poisoned on Windows: a
    // later write (or a read that touches the WAL) still fails READONLY. A
    // confirmed race is therefore NOT accepted on this handle; the original
    // error is rethrown unmarked so openDatabase retries with a fresh handle
    // inside its bounded budget.
    if (confirmedWalRace) throw err;
    if (mode !== '' || !isFileWritable(file)) markNonRetryable(err);
    throw err;
  }
}

/**
 * Opens (or creates) the metadata database and brings it up to the schema
 * version this build understands.
 *
 * @param {string} file the database file; ':memory:' is accepted
 * @param {object} [options]
 * @param {number} [options.busyTimeoutMs]
 * @param {number} [options.targetVersion] the version to migrate to
 * @param {boolean} [options.migrate=true] set false to open as-is
 * @returns {object} the open database handle
 */
export function openDatabase(file, options = {}) {
  const sqlite = loadSqlite();
  if (!sqlite) {
    const e = new Error('SQLITE_NOT_AVAILABLE');
    e.code = 'SQLITE_NOT_AVAILABLE';
    throw e;
  }
  const {
    busyTimeoutMs = DEFAULT_BUSY_TIMEOUT_MS,
    targetVersion = null,
    migrate = true,
  } = options;

  if (file !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  }
  const settings = {
    busyTimeoutMs: Number(busyTimeoutMs) | 0,
    synchronous: 1, // PRAGMA synchronous = NORMAL
    foreignKeys: 1, // PRAGMA foreign_keys = ON
  };
  const retries = raceRetryBudget(settings.busyTimeoutMs);

  // Phase 1 -- open a fresh handle and switch it to WAL. A handle that lost
  // the WAL-switch lock stays poisoned for the rest of its lifetime on
  // Windows, so a retry always opens a NEW handle instead of retrying
  // statements on the same one. Only an unclassified READONLY error (the
  // probe could not confirm a non-WAL mode) is retried, bounded by the busy
  // timeout budget. Confirmed non-WAL / read-only errors are marked
  // non-retryable by ensureWalMode and thrown at once; non-READONLY errors
  // (a real lock, a damaged file, ...) are never retried.
  let db = null;
  for (let attempt = 0; ; attempt++) {
    const candidate = new sqlite.DatabaseSync(file);
    try {
      // The pragmas are set BEFORE any transaction, because a pragma that
      // changes the journal mode cannot run inside a transaction.
      candidate.exec(`PRAGMA busy_timeout = ${settings.busyTimeoutMs}`);
      ensureWalMode(candidate, file);
      db = candidate;
      break;
    } catch (e) {
      // Release the handle before retrying or throwing: on Windows an open
      // handle keeps the data directory locked for the process lifetime.
      try { candidate.close(); } catch { /* already closed */ }
      if (!isRetryableReadonly(e) || attempt >= retries) throw e;
      Atomics.wait(raceRetryPause, 0, 0, RACE_RETRY_PAUSE_MS);
    }
  }

  // Phase 2 -- connection settings and migration. A transaction BEGIN race
  // is retried inside withTransaction (with a reopen of the poisoned handle)
  // rather than by retrying the whole open.
  try {
    db.exec('PRAGMA synchronous = NORMAL');
    db.exec('PRAGMA foreign_keys = ON');
    HANDLE_SETTINGS.set(db, settings);
    if (migrate) migrateDatabase(db, targetVersion);
    return db;
  } catch (e) {
    closeDatabase(db);
    throw e;
  }
}

/** Closes a database handle, ignoring a handle that is already closed. */
export function closeDatabase(db) {
  try { db.close(); } catch { /* already closed */ }
}

/**
 * The schema version the database currently carries, or 0 when the database
 * is empty (no `meta` table yet).
 */
export function currentVersion(db) {
  const hasMeta = db
    .prepare(`SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name='meta'`)
    .get();
  if (!hasMeta || Number(hasMeta.n) === 0) return 0;
  const row = db.prepare(`SELECT value FROM meta WHERE key='schema_version'`).get();
  if (!row) return 0;
  const v = Number(row.value);
  return Number.isInteger(v) && v >= 0 ? v : 0;
}

/**
 * The columns a table carries, or null when the table does not exist.
 */
function tableColumns(db, table) {
  // The table name comes from this module's own schema declarations, never
  // from user input, so it is safe to inline it into the pragma.
  let rows;
  try {
    rows = db.prepare(`PRAGMA table_info(${table})`).all();
  } catch {
    return null;
  }
  if (!rows.length) return null;
  return new Set(rows.map((r) => String(r.name)));
}

/**
 * Refuses to apply a step whose objects already exist with a DIFFERENT
 * shape.
 *
 * The steps declare the tables they create and the columns those tables
 * must have. A table that exists with the expected columns is the table
 * the step would have created -- applying the step is a no-op for it, and
 * that is what makes the step idempotent. A table that exists with a
 * DIFFERENT shape is a FOREIGN table: the step would adopt it silently
 * (the DDL says `IF NOT EXISTS`) and the layer would then fail later on a
 * column that is not there. Refusing here is the honest answer.
 *
 * @throws {Error} with code `SCHEMA_OBJECT_CONFLICT`
 */
function assertStepObjectsAbsent(db, step) {
  const tables = step.tables ?? {};
  for (const [table, expected] of Object.entries(tables)) {
    const columns = tableColumns(db, table);
    if (!columns) continue; // the table does not exist: the step creates it
    const missing = expected.filter((c) => !columns.has(c));
    if (missing.length) {
      const e = new Error(
        `SCHEMA_OBJECT_CONFLICT: the table "${table}" already exists with a different shape ` +
        `(missing: ${missing.join(', ')}) -- step ${step.version} was refused`
      );
      e.code = 'SCHEMA_OBJECT_CONFLICT';
      e.table = table;
      e.missing = missing;
      e.version = step.version;
      throw e;
    }
  }
}

/**
 * Starts a write transaction, retrying the Windows READONLY lock race.
 *
 * The BEGIN is retried at most `raceRetryBudget(busyTimeoutMs)` times with a
 * RACE_RETRY_PAUSE_MS pause. Only READONLY-class errors that are not marked
 * non-retryable qualify; a probe that confirms a non-WAL journal mode or an
 * unwritable file marks the error non-retryable and throws it at once. On
 * Windows the connection that lost the race stays poisoned, so each retry
 * reopens the SAME DatabaseSync object (close + open) and restores its
 * pragmas before trying BEGIN IMMEDIATE again. The transaction body is never
 * executed until a BEGIN has succeeded.
 */
function beginImmediate(db) {
  const settings = handleSettings(db);
  const retries = raceRetryBudget(settings ? settings.busyTimeoutMs : DEFAULT_BUSY_TIMEOUT_MS);
  for (let attempt = 0; ; attempt++) {
    try {
      db.exec('BEGIN IMMEDIATE');
      return;
    } catch (err) {
      if (!isRetryableReadonly(err)) throw err;
      let location = '';
      try {
        location = typeof db.location === 'function' ? String(db.location() ?? '') : '';
      } catch { location = ''; }
      if (location && location !== ':memory:') {
        const mode = readJournalModeAfterRace(location);
        if ((mode !== '' && mode !== 'wal') || !isFileWritable(location)) {
          markNonRetryable(err);
          throw err;
        }
      }
      if (attempt >= retries) throw err;
      Atomics.wait(raceRetryPause, 0, 0, RACE_RETRY_PAUSE_MS);
      if (!reopenForRaceRetry(db, settings)) throw err;
    }
  }
}

/**
 * Runs `fn` inside a transaction.
 *
 * BEGIN IMMEDIATE takes the write lock up front, so two concurrent writers
 * serialise at the BEGIN rather than one of them failing at COMMIT with
 * SQLITE_BUSY. The function receives the database handle.
 *
 * The BEGIN is retried, bounded by the connection's busy timeout, when a
 * concurrent opener makes it fail with the Windows READONLY race; the
 * transaction body is only run once a BEGIN has succeeded (see
 * `beginImmediate`).
 *
 * The transaction is rolled back when the function throws, and the error is
 * re-thrown unchanged.
 */
export function withTransaction(db, fn) {
  beginImmediate(db);
  try {
    const result = fn(db);
    db.exec('COMMIT');
    return result;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* the transaction was already closed */ }
    throw e;
  }
}

/**
 * Migrates the database to `targetVersion` (the newest known version by
 * default).
 *
 * Each step runs in its OWN transaction, and the version is written in the
 * SAME transaction as the step's objects. A step that fails therefore leaves
 * the database at the previous version with none of its objects applied.
 *
 * The version is re-read INSIDE the step's transaction. That is what makes
 * two concurrent migrators safe: the first one applies the step and writes
 * the version, the second one -- which waited for the write lock -- reads
 * the version again, sees the step is already applied and skips it. Reading
 * the version outside the transaction (as an earlier revision of this module
 * did) let two migrators apply the same non-idempotent step and one of them
 * failed with "duplicate column name".
 *
 * The function is idempotent: a database that is already at the target
 * version is not touched.
 *
 * @returns {{from:number,to:number,applied:number[]}}
 */
export function migrateDatabase(db, targetVersion = null) {
  const target = targetVersion === null ? latestVersion() : targetVersion;
  const from = currentVersion(db);
  if (from > target) {
    const e = new Error('SCHEMA_TOO_NEW');
    e.code = 'SCHEMA_TOO_NEW';
    e.from = from;
    e.to = target;
    throw e;
  }
  const applied = [];
  for (const step of MIGRATIONS) {
    if (step.version > target) break;
    // The step decides INSIDE the transaction whether it still has to run.
    const ran = withTransaction(db, (d) => {
      const version = currentVersion(d);
      if (step.version <= version) return false;
      assertStepObjectsAbsent(d, step);
      for (const stmt of step.up) d.exec(stmt);
      d.prepare(
        `INSERT INTO meta(key,value) VALUES('schema_version',?)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value`
      ).run(String(step.version));
      return true;
    });
    if (ran) applied.push(step.version);
  }
  return { from, to: target, applied };
}

/**
 * Reverts the database to `version` -- the explicit, operator-requested
 * downgrade.
 *
 * The steps ABOVE `version` are reverted, in DESCENDING order: to go from
 * version 2 to version 1 the `down` of step 2 runs; to go to version 0 the
 * `down` of step 2 and then of step 1 run.
 *
 * The data in the dropped tables is gone afterwards; see the policy in
 * `schema.mjs`. A downgrade NEVER happens implicitly: only this function
 * performs one, and only when it is asked to.
 *
 * Like the upgrade, the version is re-read inside the step's transaction,
 * so two concurrent downgrades cannot revert the same step twice.
 *
 * @param {object} db the open database handle
 * @param {number} version the version to go back to
 * @returns {{from:number,to:number,applied:number[]}}
 */
export function downgradeDatabase(db, version) {
  if (!Number.isInteger(version) || version < 0) {
    const e = new Error('INVALID_TARGET_VERSION');
    e.code = 'INVALID_TARGET_VERSION';
    throw e;
  }
  const current = currentVersion(db);
  if (version > current) {
    const e = new Error('SCHEMA_TOO_NEW');
    e.code = 'SCHEMA_TOO_NEW';
    e.from = current;
    e.to = version;
    throw e;
  }
  const applied = [];
  // Descending: the highest version is reverted first, because each `down`
  // reverts the database from its own version to the one below it.
  const steps = MIGRATIONS.filter((m) => m.version > version && m.version <= current)
    .sort((a, b) => b.version - a.version);
  for (const step of steps) {
    const ran = withTransaction(db, (d) => {
      const version = currentVersion(d);
      if (step.version > version) return false;
      for (const stmt of step.down) d.exec(stmt);
      // The `meta` table is dropped by step 1's `down`, so the version row
      // is only rewritten while the table still exists. Once it is gone the
      // database has no version at all, which `currentVersion` reports as 0.
      const hasMeta = d
        .prepare(`SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name='meta'`)
        .get();
      if (Number(hasMeta?.n ?? 0) > 0) {
        d.prepare(
          `INSERT INTO meta(key,value) VALUES('schema_version',?)
           ON CONFLICT(key) DO UPDATE SET value=excluded.value`
        ).run(String(step.version - 1));
      }
      return true;
    });
    if (ran) applied.push(step.version);
  }
  return { from: current, to: version, applied };
}
