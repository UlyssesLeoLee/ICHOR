/**
 * ATS-218 -- the CONSISTENT BACKUP and VERIFIED RESTORE of a data directory.
 *
 * WHAT THIS MODULE IS
 * -------------------
 * ATS-206 backs up two files before a migration (`state.json`, `metadata.db`).
 * That is not a backup of the INSTALLATION: the evidence blobs, the retention
 * journal and the credential reference index are not in it, and nothing
 * verifies that the copies still match what was archived. This module backs
 * up the whole data directory as ONE consistent snapshot and restores it only
 * after every digest has been verified.
 *
 * The design is `docs/41-ATS218-BACKUP-RESTORE.md`. The properties it buys:
 *
 *   * CONSISTENCY. The single-instance lock (ATS-207) is held for the whole
 *     snapshot, so no Bridge writes under it. The SQLite mirror is
 *     checkpointed (WAL truncated) before it is copied, so the copy is a
 *     single-file database, not a torn pair.
 *   * ATOMICITY. Everything is written into a `.backup-tmp-*` directory; the
 *     manifest is written LAST; the rename to `backup-*` is the commit point.
 *     An interrupted backup is not a usable backup -- the resolver refuses
 *     the temp tree explicitly.
 *   * INDEPENDENCE. Hard links are BROKEN: the store blobs share inodes with
 *     the run files, and a backup that shared them too would be changed by
 *     whatever changes the live data. Every file is a byte copy, and the
 *     digest in the manifest is the digest of the COPY.
 *   * VERIFICATION BEFORE WRITE. Restore verifies the manifest, every
 *     SHA-256, the state schema and every run's evidence BEFORE it writes a
 *     single byte to the target. A partial, tampered or ambiguous backup is
 *     refused with the offending file NAMED.
 *   * THE ACTIVE DIRECTORY IS NEVER OVERWRITTEN. A target held by a live
 *     Bridge is refused; a non-empty target is refused unless `--replace`,
 *     and `--replace` moves the old directory aside -- it never deletes it.
 *   * CREDENTIALS TRAVEL AS REFERENCES ONLY (ATS-213). The index is checked
 *     for plaintext fields before the backup; a plaintext-bearing index
 *     refuses the backup, and the value never appears in an error or a log.
 *
 * WHAT IT DOES NOT CLAIM
 * ----------------------
 * The manifest is NOT signed (the same boundary as ATS-209): an attacker who
 * can write the backup directory can rewrite a file and its manifest together.
 * What is detected is a backup that no longer matches its own manifest.
 * Restore is an OFFLINE operation: the lock check refuses a RUNNING Bridge,
 * but the operator owns the window in which no new Bridge starts.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  acquireBridgeLock, releaseBridgeLock, verifyBridgeLock, lockPath, readBridgeLock,
} from '../core.mjs';
import { sha256OfFile, verifyEvidence } from './manifest.mjs';
import { openDatabase, closeDatabase, sqliteAvailable, currentVersion } from '../sqlite/db.mjs';
import { isValidRunId } from '../core.mjs';

/** The manifest file of a backup. */
export const BACKUP_MANIFEST_FILENAME = 'backup-manifest.json';
/** The version of the backup format this build writes and reads. */
export const BACKUP_VERSION = 1;
/** The prefix of an UNCOMMITTED backup tree. It is never a usable backup. */
export const BACKUP_TMP_PREFIX = '.backup-tmp-';
/** The prefix of a COMMITTED backup directory. */
export const BACKUP_DIR_PREFIX = 'backup-';

/** The top-level files of the data directory that are part of the backup. */
const TOP_FILES = ['state.json', 'metadata.db', 'credentials.json', 'evidence-retention-journal.jsonl'];
/** The directories of the data directory that are walked into. */
const WALK_DIRS = ['runs', 'evidence-store'];
/** Names that are never data: lock, write/migration intermediates, WAL sidecars. */
const EXCLUDED_NAME = /(\.tmp|\.bak|\.link|\.migration-journal\.json|\.migration-marker\.json|\.rolled-back)$/;
const EXCLUDED_EXACT = new Set(['bridge.lock', 'metadata.db-wal', 'metadata.db-shm']);

/** An error with a stable code, so callers branch on the code, not the text. */
function backupError(code, message, extra = {}) {
  const e = new Error(message);
  e.code = code;
  Object.assign(e, extra);
  return e;
}

/** A UTC stamp that is safe in a directory name. */
function stamp(now = new Date()) {
  return now.toISOString().replace(/[:.]/g, '-');
}

/** True when `candidate` is inside `root` (or is it), case-folded on Windows. */
function isWithin(root, candidate) {
  const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const rel = path.relative(fold(path.resolve(root)), fold(path.resolve(candidate)));
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
}

/**
 * The credential reference index must hold REFERENCES only (ATS-213).
 *
 * The contract of the index has no `secret` field; this is the fail-closed
 * re-check at the backup boundary. A plaintext-bearing entry refuses the
 * backup. The error names the entry ID -- never the value.
 */
export function assertCredentialRefsOnly(indexFile) {
  if (!fs.existsSync(indexFile)) return { ok: true, checked: 0 };
  let index;
  try { index = JSON.parse(fs.readFileSync(indexFile, 'utf8')); }
  catch {
    throw backupError('BACKUP_CREDENTIAL_INDEX_CORRUPT', 'the credential reference index could not be parsed');
  }
  const entries = Array.isArray(index?.credentials) ? index.credentials : [];
  for (const entry of entries) {
    for (const field of ['secret', 'value', 'password', 'plaintext']) {
      if (entry && Object.prototype.hasOwnProperty.call(entry, field)) {
        throw backupError(
          'BACKUP_CREDENTIAL_PLAINTEXT',
          `the credential reference index carries a plaintext field; entry ${entry.id ?? '(no id)'} was refused`,
          { entryId: entry?.id ?? null }
        );
      }
    }
  }
  return { ok: true, checked: entries.length };
}

/**
 * Checkpoints the SQLite mirror so the copy is a consistent single file.
 *
 * The WAL is truncated INTO the database and the handle is closed before the
 * copy. A Node build without `node:sqlite` cannot checkpoint: a non-empty WAL
 * then refuses the backup (a torn pair is not a snapshot); without a WAL the
 * file is copied as-is. An absent mirror is not an error -- it is derived data
 * that `state.json` can rebuild.
 */
export function checkpointMirror(dataDir) {
  const file = path.join(dataDir, 'metadata.db');
  if (!fs.existsSync(file)) return { present: false, checkpointed: false, schemaVersion: null };
  const wal = `${file}-wal`;
  const hasWal = fs.existsSync(wal) && fs.statSync(wal).size > 0;
  if (!sqliteAvailable()) {
    if (hasWal) {
      throw backupError(
        'BACKUP_SQLITE_UNAVAILABLE',
        'the SQLite mirror has a non-empty WAL and this Node build cannot checkpoint it; the backup was refused'
      );
    }
    return { present: true, checkpointed: false, schemaVersion: null };
  }
  let db = null;
  try {
    db = openDatabase(file, { migrate: false, busyTimeoutMs: 1000 });
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const version = currentVersion(db);
    return { present: true, checkpointed: true, schemaVersion: version };
  } catch (e) {
    throw backupError('BACKUP_SQLITE_CHECKPOINT_FAILED', `the SQLite mirror could not be checkpointed (${e.message})`);
  } finally {
    if (db) closeDatabase(db);
  }
}

/**
 * The files of the data directory that belong to the snapshot.
 *
 * Returns relative paths with `/` separators, sorted, plus the links that
 * were SKIPPED (a link is not data; following it would pull foreign files
 * into the backup). `state.json` must exist -- there is nothing to back up
 * without it, and a corrupt one is refused rather than archived.
 */
export function collectBackupFiles(dataDir) {
  const stateFile = path.join(dataDir, 'state.json');
  if (!fs.existsSync(stateFile)) {
    throw backupError('BACKUP_NO_STATE', `there is no state.json in ${dataDir}; nothing to back up`);
  }
  let state;
  try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); }
  catch (e) {
    throw backupError('BACKUP_STATE_CORRUPT', `state.json could not be parsed (${e.message}); the backup was refused`);
  }
  if (!state || state.schema !== 1 || !Array.isArray(state.projects) || !Array.isArray(state.runs)) {
    throw backupError('BACKUP_STATE_CORRUPT', 'state.json is not a schema-1 state; the backup was refused');
  }
  const files = [];
  const skippedLinks = [];
  const excluded = (name) => EXCLUDED_EXACT.has(name) || EXCLUDED_NAME.test(name);
  for (const name of TOP_FILES) {
    const full = path.join(dataDir, name);
    if (!fs.existsSync(full)) continue;
    const st = fs.lstatSync(full);
    if (st.isSymbolicLink()) { skippedLinks.push(name); continue; }
    if (!st.isFile() || excluded(name)) continue;
    files.push(name);
  }
  const walk = (dir, rel) => {
    let items;
    try { items = fs.readdirSync(dir, { withFileTypes: true }); }
    catch { return; }
    for (const item of items) {
      const full = path.join(dir, item.name);
      const relative = rel ? `${rel}/${item.name}` : item.name;
      if (item.isSymbolicLink()) { skippedLinks.push(relative); continue; }
      if (item.isDirectory()) { walk(full, relative); continue; }
      if (!item.isFile() || excluded(item.name)) continue;
      files.push(relative);
    }
  };
  for (const dir of WALK_DIRS) {
    const full = path.join(dataDir, dir);
    if (fs.existsSync(full) && fs.statSync(full).isDirectory()) walk(full, dir);
  }
  files.sort();
  skippedLinks.sort();
  return { files, skippedLinks, state };
}

/**
 * Creates a consistent backup of the data directory under `outDir`.
 *
 * The order is the contract (design §3): lock -> read state -> credential
 * boundary -> checkpoint -> copy+hash -> manifest LAST -> lock re-check ->
 * atomic rename. `onBeforeCommit` is a test-only fault hook that runs right
 * before the commit point; production callers never pass it.
 *
 * @returns {{backupDir:string, files:number, bytes:number, manifest:object}}
 */
export function createBackup({ dataDir, outDir, now = new Date(), onBeforeCommit = null } = {}) {
  const data = path.resolve(dataDir);
  const out = path.resolve(outDir);
  if (isWithin(data, out)) {
    throw backupError('BACKUP_OUT_INSIDE_DATA', 'the backup destination is inside the data directory; the backup would contain itself');
  }
  const lockFile = lockPath(data);
  acquireBridgeLock(lockFile, { waitMs: 0 });
  let tmp = null;
  try {
    const { files, skippedLinks, state } = collectBackupFiles(data);
    assertCredentialRefsOnly(path.join(data, 'credentials.json'));
    const sqlite = checkpointMirror(data);
    fs.mkdirSync(out, { recursive: true });
    tmp = path.join(out, `${BACKUP_TMP_PREFIX}${process.pid}-${crypto.randomUUID()}`);
    fs.mkdirSync(path.join(tmp, 'data'), { recursive: true });
    const entries = [];
    let bytes = 0;
    for (const relative of files) {
      const source = path.join(data, relative);
      const target = path.join(tmp, 'data', relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      // A BYTE copy: the hard link to the live file is deliberately broken.
      fs.copyFileSync(source, target);
      // The digest of the COPY, not of the source (the storeBlob rule): a
      // truncated copy must not be archived under a digest it does not match.
      const sha256 = sha256OfFile(target);
      const size = fs.statSync(target).size;
      entries.push({ path: relative, size, sha256 });
      bytes += size;
    }
    const manifest = {
      version: BACKUP_VERSION,
      tool: 'ats218-backup',
      createdAt: now.toISOString(),
      complete: true,
      source: { stateSchema: 1, runs: state.runs.length, projects: state.projects.length },
      sqlite,
      files: entries,
      skippedLinks,
    };
    // The manifest is written LAST: its presence means every file is in place.
    fs.writeFileSync(path.join(tmp, BACKUP_MANIFEST_FILENAME), JSON.stringify(manifest, null, 2), 'utf8');
    if (onBeforeCommit) onBeforeCommit();
    // The snapshot is only trustworthy while the lock is still ours.
    const held = verifyBridgeLock(lockFile);
    if (!held.held) {
      throw backupError('BACKUP_LOCK_LOST', `the data directory lock was lost during the snapshot (${held.reason}); the backup was aborted`);
    }
    const backupDir = path.join(out, `${BACKUP_DIR_PREFIX}${stamp(now)}-${crypto.randomUUID().slice(0, 8)}`);
    // THE COMMIT POINT: before this rename there is no usable backup.
    fs.renameSync(tmp, backupDir);
    tmp = null;
    return { backupDir, files: entries.length, bytes, manifest };
  } finally {
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* best effort */ } }
    releaseBridgeLock(lockFile);
  }
}

/**
 * Resolves the backup directory a restore should read.
 *
 * A direct backup directory is used; a parent with EXACTLY ONE committed
 * backup is resolved to it; zero or several are refused (an ambiguous backup
 * is not a choice the tool may make for the operator). An interrupted
 * `.backup-tmp-*` tree is never a backup.
 *
 * @returns {{ok:boolean, dir:string|null, reason:string, candidates:string[]}}
 */
export function resolveBackupDir(input) {
  const dir = path.resolve(input);
  const refuse = (reason, candidates = []) => ({ ok: false, dir: null, reason, candidates });
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    return refuse(`the backup path does not exist or is not a directory: ${dir}`);
  }
  if (path.basename(dir).startsWith(BACKUP_TMP_PREFIX)) {
    return refuse('the path is an interrupted backup (a temp tree); it is not a usable backup');
  }
  if (fs.existsSync(path.join(dir, BACKUP_MANIFEST_FILENAME))) {
    return { ok: true, dir, reason: '', candidates: [] };
  }
  let items;
  try { items = fs.readdirSync(dir, { withFileTypes: true }); }
  catch (e) { return refuse(`the backup path could not be read (${e.message})`); }
  const candidates = [];
  let temps = 0;
  for (const item of items) {
    if (!item.isDirectory()) continue;
    if (item.name.startsWith(BACKUP_TMP_PREFIX)) { temps += 1; continue; }
    if (!item.name.startsWith(BACKUP_DIR_PREFIX)) continue;
    if (fs.existsSync(path.join(dir, item.name, BACKUP_MANIFEST_FILENAME))) candidates.push(item.name);
  }
  candidates.sort();
  if (candidates.length === 1) {
    return { ok: true, dir: path.join(dir, candidates[0]), reason: '', candidates };
  }
  if (candidates.length === 0) {
    const hint = temps ? ` (only ${temps} interrupted temp tree(s) are present; they are not usable backups)` : '';
    return refuse(`no committed backup found in ${dir}${hint}`);
  }
  return refuse(`the backup is ambiguous: ${candidates.length} committed backups are present; name one explicitly`, candidates);
}

/** True when a manifest entry is a safe relative path inside `data/`. */
function safeEntryPath(relative) {
  if (typeof relative !== 'string' || !relative) return false;
  if (relative.includes('\\')) return false;
  if (path.isAbsolute(relative) || /^[a-zA-Z]:/.test(relative)) return false;
  const segments = relative.split('/');
  return segments.every((s) => s && s !== '.' && s !== '..');
}

/**
 * Verifies a backup against its own manifest -- NOTHING is written.
 *
 * Every problem is NAMED per file: `missing`, `changed`, `extra`,
 * `unsafe-path`, `manifest`, `state`, `evidence`. The run evidence inside the
 * backup is verified too (a cleaned run is usable, ATS-209 semantics), so a
 * restore can promise that the restored records and attachments verify.
 *
 * @returns {{ok:boolean, problems:object[], manifest:object|null, files:number, bytes:number, runs:number}}
 */
export function verifyBackup(dir) {
  const problems = [];
  const problem = (kind, file, detail = {}) => problems.push({ kind, file, ...detail });
  const manifestFile = path.join(dir, BACKUP_MANIFEST_FILENAME);
  let manifest = null;
  try { manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8')); }
  catch (e) {
    problem('manifest', BACKUP_MANIFEST_FILENAME, { reason: `could not be read (${e.code ?? e.message})` });
    return { ok: false, problems, manifest: null, files: 0, bytes: 0, runs: 0 };
  }
  if (!manifest || manifest.version !== BACKUP_VERSION) {
    problem('manifest', BACKUP_MANIFEST_FILENAME, { reason: `unsupported version ${manifest?.version}` });
  }
  if (manifest?.complete !== true) {
    problem('manifest', BACKUP_MANIFEST_FILENAME, { reason: 'the manifest is not marked complete (an interrupted backup)' });
  }
  const files = Array.isArray(manifest?.files) ? manifest.files : [];
  if (!files.length) problem('manifest', BACKUP_MANIFEST_FILENAME, { reason: 'the manifest lists no files' });
  if (!files.some((f) => f?.path === 'state.json')) {
    problem('manifest', BACKUP_MANIFEST_FILENAME, { reason: 'the manifest does not list state.json' });
  }
  const dataRoot = path.join(dir, 'data');
  const listed = new Set();
  let bytes = 0;
  for (const entry of files) {
    if (!safeEntryPath(entry?.path)) {
      problem('unsafe-path', String(entry?.path), { reason: 'the entry is not a safe relative path inside data/' });
      continue;
    }
    listed.add(entry.path);
    const full = path.join(dataRoot, entry.path);
    let stat;
    try { stat = fs.statSync(full); }
    catch { problem('missing', entry.path); continue; }
    if (!stat.isFile()) { problem('missing', entry.path, { reason: 'not a file' }); continue; }
    if (stat.size !== entry.size) {
      problem('changed', entry.path, { expected: `size ${entry.size}`, actual: `size ${stat.size}` });
      continue;
    }
    let actual;
    try { actual = sha256OfFile(full); }
    catch (e) { problem('missing', entry.path, { reason: `could not be read (${e.code ?? e.message})` }); continue; }
    if (actual !== entry.sha256) {
      problem('changed', entry.path, { expected: entry.sha256, actual });
      continue;
    }
    bytes += stat.size;
  }
  // Files under data/ that the manifest does not list: a backup with foreign
  // content is not the archive the manifest describes.
  const walk = (d, rel) => {
    let items;
    try { items = fs.readdirSync(d, { withFileTypes: true }); }
    catch { return; }
    for (const item of items) {
      const full = path.join(d, item.name);
      const relative = rel ? `${rel}/${item.name}` : item.name;
      if (item.isSymbolicLink()) { problem('unsafe-path', relative, { reason: 'a link inside the backup data' }); continue; }
      if (item.isDirectory()) { walk(full, relative); continue; }
      if (!listed.has(relative)) problem('extra', relative);
    }
  };
  walk(dataRoot, '');
  // The state must be a schema-1 state, and every run's evidence in the
  // backup must verify (a cleaned run is usable, ATS-209 E7 semantics).
  let runs = 0;
  const stateEntry = files.find((f) => f?.path === 'state.json');
  if (stateEntry && !problems.some((p) => p.file === 'state.json')) {
    try {
      const state = JSON.parse(fs.readFileSync(path.join(dataRoot, 'state.json'), 'utf8'));
      if (!state || state.schema !== 1 || !Array.isArray(state.projects) || !Array.isArray(state.runs)) {
        problem('state', 'state.json', { reason: 'not a schema-1 state with projects and runs arrays' });
      } else {
        runs = state.runs.length;
        for (const run of state.runs) {
          if (!run || !isValidRunId(run.id)) continue;
          const folder = path.join(dataRoot, 'runs', run.id);
          if (!fs.existsSync(folder)) {
            if (Array.isArray(run.artifacts) && run.artifacts.length) {
              problem('missing', `runs/${run.id}`, { reason: 'the run record lists artifacts but the folder is absent' });
            }
            continue;
          }
          const verdict = verifyEvidence(folder);
          if (!verdict.ok || !verdict.verified) {
            problem('evidence', `runs/${run.id}`, {
              reason: verdict.reason || 'the evidence does not verify',
              missing: verdict.missing,
              changed: verdict.changed,
              rejected: verdict.rejected,
            });
          }
        }
      }
    } catch (e) {
      problem('state', 'state.json', { reason: `could not be parsed (${e.message})` });
    }
  }
  return { ok: problems.length === 0, problems, manifest, files: files.length, bytes, runs };
}

/**
 * Restores a verified backup to a target directory.
 *
 * The verification ALWAYS runs first (dry-run and real restore alike). The
 * target is refused when a live Bridge holds it, when it overlaps the
 * backup, and when it is non-empty without `replace`. `replace` moves the old
 * directory aside -- it never deletes data. The write is a temp copy plus an
 * atomic rename; a failed rename puts the old directory back.
 *
 * @returns {{ok:boolean, dryRun:boolean, files:number, bytes:number, runs:number,
 *            targetDir:string, replace:boolean, aside:string|null}}
 */
export function restoreBackup({ backupDir, targetDir, dryRun = false, replace = false } = {}) {
  const resolved = resolveBackupDir(backupDir);
  if (!resolved.ok) {
    throw backupError('RESTORE_BACKUP_REFUSED', resolved.reason, { candidates: resolved.candidates });
  }
  const verdict = verifyBackup(resolved.dir);
  if (!verdict.ok) {
    throw backupError('RESTORE_BACKUP_INVALID', 'the backup does not verify; nothing was written', { problems: verdict.problems });
  }
  const target = path.resolve(targetDir);
  if (isWithin(target, resolved.dir) || isWithin(resolved.dir, target)) {
    throw backupError('RESTORE_TARGET_OVERLAP', 'the target and the backup overlap; the restore would overwrite itself');
  }
  const holder = readBridgeLock(lockPath(target));
  if (holder) {
    throw backupError('RESTORE_TARGET_BUSY', `the target is held by a running Bridge (pid ${holder.pid}); the restore was refused`, { holder });
  }
  const exists = fs.existsSync(target);
  const nonEmpty = exists && fs.readdirSync(target).length > 0;
  if (nonEmpty && !replace) {
    throw backupError('RESTORE_TARGET_NOT_EMPTY', `the target ${target} is not empty; pass --replace to move it aside, or choose an isolated directory`);
  }
  const plan = {
    ok: true,
    dryRun: Boolean(dryRun),
    files: verdict.files,
    bytes: verdict.bytes,
    runs: verdict.runs,
    targetDir: target,
    replace: nonEmpty,
    aside: null,
  };
  if (dryRun) return plan;
  const tmp = `${target}.restore-tmp-${process.pid}-${crypto.randomUUID()}`;
  let aside = null;
  try {
    for (const entry of verdict.manifest.files) {
      const source = path.join(resolved.dir, 'data', entry.path);
      const dest = path.join(tmp, entry.path);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(source, dest);
    }
    if (nonEmpty) {
      aside = `${target}.pre-restore-${stamp()}-${crypto.randomUUID().slice(0, 8)}`;
      fs.renameSync(target, aside);
    }
    try {
      fs.renameSync(tmp, target);
    } catch (e) {
      // The old directory goes back: a failed restore must not leave the
      // operator without either the old data or the new.
      if (aside) { try { fs.renameSync(aside, target); aside = null; } catch { /* reported below */ } }
      throw e;
    }
  } catch (e) {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* best effort */ }
    throw backupError('RESTORE_WRITE_FAILED', `the restore could not be written (${e.message})`, { aside });
  }
  // The restored state must load: the promise of the restore is a USABLE
  // directory, not a pile of copied bytes.
  try {
    const state = JSON.parse(fs.readFileSync(path.join(target, 'state.json'), 'utf8'));
    if (!state || state.schema !== 1) throw new Error('not a schema-1 state');
  } catch (e) {
    throw backupError('RESTORE_VERIFY_FAILED', `the restored state.json does not load (${e.message})`, { aside });
  }
  return { ...plan, aside };
}