/**
 * ATS-218 -- the backup/restore core: the unit tests.
 *
 * The properties under test are properties of the FILESYSTEM and of the
 * backup contract (docs/41-ATS218-BACKUP-RESTORE.md):
 *
 *   * the snapshot scope and its exclusions (lock, temp files, WAL sidecars,
 *     links);
 *   * the manifest carries the SHA-256 of every COPY;
 *   * hard links are broken -- a later tamper of the live data cannot reach
 *     into the backup;
 *   * the single-instance lock guards the snapshot, and an interrupted
 *     backup leaves NO usable backup;
 *   * credentials travel as references only, and a plaintext-bearing index
 *     refuses the backup without leaking the value;
 *   * restore verifies before it writes, refuses partial/ambiguous backups
 *     and active targets, and `--replace` moves the old data aside.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  BACKUP_MANIFEST_FILENAME, BACKUP_DIR_PREFIX, BACKUP_TMP_PREFIX,
  createBackup, resolveBackupDir, verifyBackup, restoreBackup,
} from '../server/evidence/backup.mjs';
import { buildManifest, sha256OfFile, verifyEvidence } from '../server/evidence/manifest.mjs';
import { cleanRunEvidence } from '../server/evidence/manifest.mjs';
import { storeBlob, storeDirOf, blobPath } from '../server/evidence/store.mjs';
import { acquireBridgeLock, releaseBridgeLock, lockPath, readBridgeLock } from '../server/core.mjs';
import { openDatabase, closeDatabase } from '../server/sqlite/db.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ats218-backup-'));
const digestOf = (text) => crypto.createHash('sha256').update(text).digest('hex');
const RUN_ID = 'run_1_000000000000000000000001';

/**
 * A data directory with one finished run, a store blob, the retention
 * journal and a reference-only credential index.
 */
function makeDataDir({ withStore = true, withCredentials = true } = {}) {
  const dir = tmp();
  const data = path.join(dir, 'data');
  const folder = path.join(data, 'runs', RUN_ID);
  fs.mkdirSync(folder, { recursive: true });
  const report = '{"ok":true}';
  fs.writeFileSync(path.join(folder, 'report.json'), report);
  fs.writeFileSync(path.join(folder, 'events.jsonl'), '{"seq":1,"type":"run.queued"}\n{"seq":2,"type":"run.finished"}\n');
  fs.writeFileSync(path.join(folder, 'stdout.log'), 'one passing case\n');
  const run = {
    id: RUN_ID, status: 'passed',
    createdAt: '2026-12-01T00:00:00.000Z', finishedAt: '2026-12-01T00:00:00.000Z',
  };
  fs.writeFileSync(path.join(folder, 'manifest.json'), JSON.stringify(buildManifest(run, folder)));
  const artifacts = [{ file: 'report.json', size: report.length, sha256: digestOf(report) }];
  fs.writeFileSync(path.join(data, 'state.json'), JSON.stringify({
    schema: 1, projects: [], runs: [{ ...run, artifacts, summary: { total: 1 }, events: [{ seq: 1 }, { seq: 2 }], attempts: [] }],
  }, null, 2));
  if (withStore) {
    const stored = storeBlob(storeDirOf(data), path.join(folder, 'report.json'), digestOf(report));
    assert.equal(stored.stored, true);
  }
  fs.writeFileSync(path.join(data, 'evidence-retention-journal.jsonl'), '{"at":"2026-12-01T00:00:00.000Z","runId":"run_1_000000000000000000000000","removed":[]}\n');
  if (withCredentials) {
    fs.writeFileSync(path.join(data, 'credentials.json'), JSON.stringify({
      version: 'credential-store/v1',
      credentials: [{ id: 'cred_000000000000000000000001', name: 'api token', provider: 'openai', target: 'ATS:ai-test-studio:cred_000000000000000000000001', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', fingerprint: 'abcd1234' }],
    }));
  }
  // Things that must NOT travel: a stale lock, a write temp file.
  fs.writeFileSync(path.join(data, 'bridge.lock'), JSON.stringify({ pid: 99999999, startedAt: '2020-01-01T00:00:00.000Z' }));
  fs.writeFileSync(path.join(data, 'state.json.123.tmp'), 'half a state');
  return { dir, data, folder, report };
}

const committedBackups = (outDir) => fs.existsSync(outDir)
  ? fs.readdirSync(outDir).filter((n) => n.startsWith(BACKUP_DIR_PREFIX))
  : [];

test('UT-BKP-218-01: the snapshot scope includes the data and excludes the lock/temp/links', () => {
  const { dir, data } = makeDataDir();
  // A junction inside the run folder: not data, must be skipped and recorded
  // (a directory junction needs no privilege on Windows, unlike a file link).
  fs.symlinkSync(data, path.join(data, 'runs', RUN_ID, 'lnk'), 'junction');
  const out = path.join(dir, 'backups');
  const result = createBackup({ dataDir: data, outDir: out });
  const paths = result.manifest.files.map((f) => f.path);
  for (const expected of ['state.json', 'credentials.json', 'evidence-retention-journal.jsonl', `runs/${RUN_ID}/report.json`, `runs/${RUN_ID}/manifest.json`, `runs/${RUN_ID}/events.jsonl`, `runs/${RUN_ID}/stdout.log`]) {
    assert.ok(paths.includes(expected), `${expected} must be in the backup: ${paths.join(', ')}`);
  }
  assert.ok(paths.some((p) => p.startsWith('evidence-store/')), 'the store blob must be in the backup');
  assert.ok(!paths.includes('bridge.lock'), 'the lock is process state, not data');
  assert.ok(!paths.includes('state.json.123.tmp'), 'a write temp file is not committed data');
  assert.ok(!paths.some((p) => p.endsWith('/lnk')), 'a link is not data');
  assert.deepEqual(result.manifest.skippedLinks, [`runs/${RUN_ID}/lnk`]);
  assert.equal(result.manifest.complete, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-BKP-218-02: the manifest carries the SHA-256 of every copied file', () => {
  const { dir, data } = makeDataDir();
  const result = createBackup({ dataDir: data, outDir: path.join(dir, 'backups') });
  for (const entry of result.manifest.files) {
    const full = path.join(result.backupDir, 'data', entry.path);
    assert.equal(fs.statSync(full).size, entry.size, `${entry.path}: size`);
    assert.equal(sha256OfFile(full), entry.sha256, `${entry.path}: digest of the copy`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-BKP-218-03: hard links are broken -- a live tamper cannot reach the backup', () => {
  const { dir, data, folder, report } = makeDataDir();
  // Link the run file to the store blob, as the bridge does.
  const blob = blobPath(storeDirOf(data), digestOf(report));
  fs.linkSync(blob, path.join(folder, 'hardlinked.json'));
  const result = createBackup({ dataDir: data, outDir: path.join(dir, 'backups') });
  const backupBlob = path.join(result.backupDir, 'data', 'evidence-store', digestOf(report).slice(0, 2), digestOf(report).slice(2, 4), digestOf(report));
  assert.equal(fs.statSync(backupBlob).nlink, 1, 'the backup copy must be an independent file');
  // Tamper the LIVE blob in place: the backup must not change.
  fs.writeFileSync(blob, 'TAMPERED LIVE BYTES');
  assert.equal(sha256OfFile(backupBlob), digestOf(report), 'the backup must survive the live tamper');
  assert.equal(verifyBackup(result.backupDir).ok, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-BKP-218-04: a live lock holder refuses the backup and is released afterwards', () => {
  const { dir, data } = makeDataDir();
  const lock = lockPath(data);
  acquireBridgeLock(lock);
  try {
    assert.throws(() => createBackup({ dataDir: data, outDir: path.join(dir, 'backups') }), (e) => e.code === 'BRIDGE_ALREADY_RUNNING');
  } finally {
    releaseBridgeLock(lock);
  }
  // After the release the backup succeeds, and the lock is free again.
  const result = createBackup({ dataDir: data, outDir: path.join(dir, 'backups') });
  assert.ok(result.backupDir);
  assert.equal(readBridgeLock(lock), null, 'the backup must release the lock');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-BKP-218-05: an interruption before the commit point leaves NO usable backup', () => {
  const { dir, data } = makeDataDir();
  const out = path.join(dir, 'backups');
  assert.throws(
    () => createBackup({ dataDir: data, outDir: out, onBeforeCommit: () => { throw new Error('simulated crash'); } }),
    /simulated crash/
  );
  assert.deepEqual(committedBackups(out), [], 'no committed backup may survive the crash');
  assert.deepEqual(fs.readdirSync(out).filter((n) => n.startsWith(BACKUP_TMP_PREFIX)), [], 'the temp tree is cleaned up');
  assert.equal(readBridgeLock(lockPath(data)), null, 'the lock is released on the failure path');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-BKP-218-06: losing the lock during the snapshot aborts the backup', () => {
  const { dir, data } = makeDataDir();
  const out = path.join(dir, 'backups');
  const lock = lockPath(data);
  assert.throws(
    () => createBackup({
      dataDir: data, outDir: out,
      onBeforeCommit: () => {
        // A different holder publishes its own record: our token is gone.
        fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, startedAt: '2026-12-18T00:00:00.000Z', token: 'someone-else' }));
      },
    }),
    (e) => e.code === 'BACKUP_LOCK_LOST'
  );
  assert.deepEqual(committedBackups(out), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-BKP-218-07: a plaintext-bearing credential index refuses the backup without leaking the value', () => {
  const { dir, data } = makeDataDir({ withCredentials: false });
  const secret = 'SUPER-SECRET-VALUE-9f3k2';
  fs.writeFileSync(path.join(data, 'credentials.json'), JSON.stringify({
    version: 'credential-store/v1',
    credentials: [{ id: 'cred_000000000000000000000002', secret }],
  }));
  let message = '';
  assert.throws(
    () => createBackup({ dataDir: data, outDir: path.join(dir, 'backups') }),
    (e) => { message = e.message; return e.code === 'BACKUP_CREDENTIAL_PLAINTEXT'; }
  );
  assert.ok(message.includes('cred_000000000000000000000002'), 'the entry id is named');
  assert.ok(!message.includes(secret), 'the secret value must not appear in the error');
  assert.deepEqual(committedBackups(path.join(dir, 'backups')), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-BKP-218-08: a missing or corrupt state refuses the backup', () => {
  const { dir, data } = makeDataDir();
  fs.rmSync(path.join(data, 'state.json'));
  assert.throws(() => createBackup({ dataDir: data, outDir: path.join(dir, 'backups') }), (e) => e.code === 'BACKUP_NO_STATE');
  fs.writeFileSync(path.join(data, 'state.json'), '{not json');
  assert.throws(() => createBackup({ dataDir: data, outDir: path.join(dir, 'backups') }), (e) => e.code === 'BACKUP_STATE_CORRUPT');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-BKP-218-09: a destination inside the data directory is refused', () => {
  const { dir, data } = makeDataDir();
  assert.throws(
    () => createBackup({ dataDir: data, outDir: path.join(data, 'backups') }),
    (e) => e.code === 'BACKUP_OUT_INSIDE_DATA'
  );
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-BKP-218-10: verifyBackup names a changed, missing or extra file', () => {
  const { dir, data } = makeDataDir();
  const { backupDir } = createBackup({ dataDir: data, outDir: path.join(dir, 'backups') });
  assert.equal(verifyBackup(backupDir).ok, true);
  // changed -- SAME SIZE, different bytes: only the SHA-256 comparison can
  // catch this (the size check alone would let it through).
  const report = path.join(backupDir, 'data', 'runs', RUN_ID, 'report.json');
  const original = fs.readFileSync(report);
  fs.writeFileSync(report, '{"ok":TRUE}');
  let verdict = verifyBackup(backupDir);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.problems.some((p) => p.kind === 'changed' && p.file === `runs/${RUN_ID}/report.json`), JSON.stringify(verdict.problems));
  fs.writeFileSync(report, original);
  // missing
  fs.rmSync(report);
  verdict = verifyBackup(backupDir);
  assert.ok(verdict.problems.some((p) => p.kind === 'missing' && p.file === `runs/${RUN_ID}/report.json`));
  fs.writeFileSync(report, original);
  // extra
  fs.writeFileSync(path.join(backupDir, 'data', 'foreign.txt'), 'not in the manifest');
  verdict = verifyBackup(backupDir);
  assert.ok(verdict.problems.some((p) => p.kind === 'extra' && p.file === 'foreign.txt'));
  fs.rmSync(path.join(backupDir, 'data', 'foreign.txt'));
  assert.equal(verifyBackup(backupDir).ok, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-BKP-218-11: an incomplete manifest, an unsafe path and a corrupt state are refused', () => {
  const { dir, data } = makeDataDir();
  const { backupDir } = createBackup({ dataDir: data, outDir: path.join(dir, 'backups') });
  const manifestFile = path.join(backupDir, BACKUP_MANIFEST_FILENAME);
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  // complete:false
  fs.writeFileSync(manifestFile, JSON.stringify({ ...manifest, complete: false }));
  assert.ok(verifyBackup(backupDir).problems.some((p) => p.kind === 'manifest'));
  // unsafe path
  fs.writeFileSync(manifestFile, JSON.stringify({ ...manifest, files: [...manifest.files, { path: '../evil.txt', size: 1, sha256: 'a'.repeat(64) }] }));
  assert.ok(verifyBackup(backupDir).problems.some((p) => p.kind === 'unsafe-path'));
  // corrupt state inside the backup
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  const stateFile = path.join(backupDir, 'data', 'state.json');
  const stateBytes = fs.readFileSync(stateFile);
  fs.writeFileSync(stateFile, '{not json');
  // the digest check fires first (changed), which is also a refusal
  assert.equal(verifyBackup(backupDir).ok, false);
  fs.writeFileSync(stateFile, stateBytes);
  assert.equal(verifyBackup(backupDir).ok, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-BKP-218-12: resolveBackupDir refuses ambiguity and interrupted trees', () => {
  const { dir, data } = makeDataDir();
  const out = path.join(dir, 'backups');
  const a = createBackup({ dataDir: data, outDir: out });
  const b = createBackup({ dataDir: data, outDir: out });
  // ambiguous parent
  const ambiguous = resolveBackupDir(out);
  assert.equal(ambiguous.ok, false);
  assert.match(ambiguous.reason, /ambiguous/);
  assert.equal(ambiguous.candidates.length, 2);
  // direct directory works
  assert.equal(resolveBackupDir(a.backupDir).ok, true);
  // a parent with exactly one committed backup resolves to it
  const single = path.join(dir, 'single');
  fs.mkdirSync(single, { recursive: true });
  fs.renameSync(b.backupDir, path.join(single, path.basename(b.backupDir)));
  assert.equal(resolveBackupDir(single).dir, path.join(single, path.basename(b.backupDir)));
  // an interrupted temp tree is never a backup
  const tmpTree = path.join(out, `${BACKUP_TMP_PREFIX}123-abc`);
  fs.mkdirSync(tmpTree, { recursive: true });
  assert.equal(resolveBackupDir(tmpTree).ok, false);
  const tmpOnly = path.join(dir, 'tmp-only');
  fs.mkdirSync(path.join(tmpOnly, `${BACKUP_TMP_PREFIX}1-x`), { recursive: true });
  const refused = resolveBackupDir(tmpOnly);
  assert.equal(refused.ok, false);
  assert.match(refused.reason, /interrupted/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-BKP-218-13: dry-run verifies and writes nothing; the isolated restore is usable', () => {
  const { dir, data, folder } = makeDataDir();
  const { backupDir } = createBackup({ dataDir: data, outDir: path.join(dir, 'backups') });
  const target = path.join(dir, 'restored');
  const plan = restoreBackup({ backupDir, targetDir: target, dryRun: true });
  assert.equal(plan.dryRun, true);
  assert.equal(fs.existsSync(target), false, 'a dry-run writes nothing');
  const result = restoreBackup({ backupDir, targetDir: target });
  assert.equal(result.ok, true);
  // The run record is the same record.
  const before = JSON.parse(fs.readFileSync(path.join(data, 'state.json'), 'utf8'));
  const after = JSON.parse(fs.readFileSync(path.join(target, 'state.json'), 'utf8'));
  assert.deepEqual(after.runs, before.runs);
  // The attachment reference verifies against the restored bytes.
  const verdict = verifyEvidence(path.join(target, 'runs', RUN_ID));
  assert.equal(verdict.verified, true, JSON.stringify(verdict));
  // The audit trail is byte-identical.
  assert.equal(
    fs.readFileSync(path.join(target, 'runs', RUN_ID, 'events.jsonl'), 'utf8'),
    fs.readFileSync(path.join(folder, 'events.jsonl'), 'utf8')
  );
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-BKP-218-14: a non-empty target is refused; --replace moves it aside intact', () => {
  const { dir, data } = makeDataDir();
  const { backupDir } = createBackup({ dataDir: data, outDir: path.join(dir, 'backups') });
  const target = path.join(dir, 'restored');
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'sentinel.txt'), 'OLD DATA');
  assert.throws(
    () => restoreBackup({ backupDir, targetDir: target }),
    (e) => e.code === 'RESTORE_TARGET_NOT_EMPTY'
  );
  assert.equal(fs.readFileSync(path.join(target, 'sentinel.txt'), 'utf8'), 'OLD DATA');
  const result = restoreBackup({ backupDir, targetDir: target, replace: true });
  assert.ok(result.aside, 'the old directory is moved aside');
  assert.equal(fs.readFileSync(path.join(result.aside, 'sentinel.txt'), 'utf8'), 'OLD DATA', 'the old data is preserved');
  assert.ok(fs.existsSync(path.join(target, 'state.json')));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-BKP-218-15: a target held by a live Bridge is refused', () => {
  const { dir, data } = makeDataDir();
  const { backupDir } = createBackup({ dataDir: data, outDir: path.join(dir, 'backups') });
  const target = path.join(dir, 'restored');
  fs.mkdirSync(target, { recursive: true });
  const lock = lockPath(target);
  acquireBridgeLock(lock);
  try {
    assert.throws(
      () => restoreBackup({ backupDir, targetDir: target, replace: true }),
      (e) => e.code === 'RESTORE_TARGET_BUSY'
    );
  } finally {
    releaseBridgeLock(lock);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-BKP-218-16: an overlapping target/backup is refused', () => {
  const { dir, data } = makeDataDir();
  const { backupDir } = createBackup({ dataDir: data, outDir: path.join(dir, 'backups') });
  assert.throws(
    () => restoreBackup({ backupDir, targetDir: path.join(backupDir, 'inside') }),
    (e) => e.code === 'RESTORE_TARGET_OVERLAP'
  );
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-BKP-218-17: a partial backup is refused with the file named and the target untouched', () => {
  const { dir, data } = makeDataDir();
  const { backupDir } = createBackup({ dataDir: data, outDir: path.join(dir, 'backups') });
  fs.rmSync(path.join(backupDir, 'data', 'runs', RUN_ID, 'report.json'));
  const target = path.join(dir, 'restored');
  let problems = [];
  assert.throws(
    () => restoreBackup({ backupDir, targetDir: target }),
    (e) => { problems = e.problems ?? []; return e.code === 'RESTORE_BACKUP_INVALID'; }
  );
  assert.ok(problems.some((p) => p.kind === 'missing' && p.file === `runs/${RUN_ID}/report.json`), JSON.stringify(problems));
  assert.equal(fs.existsSync(target), false, 'a refused restore writes nothing');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-BKP-218-18: the SQLite mirror is checkpointed and the restored database opens', () => {
  const { dir, data } = makeDataDir();
  // A real mirror with an OPEN connection: the WAL is live at backup time.
  const db = openDatabase(path.join(data, 'metadata.db'));
  db.exec('CREATE TABLE probe(id INTEGER PRIMARY KEY, note TEXT)');
  db.prepare('INSERT INTO probe(note) VALUES (?)').run('mirror row');
  try {
    const { backupDir, manifest } = createBackup({ dataDir: data, outDir: path.join(dir, 'backups') });
    assert.equal(manifest.sqlite.present, true);
    assert.equal(manifest.sqlite.checkpointed, true);
    const target = path.join(dir, 'restored');
    restoreBackup({ backupDir, targetDir: target });
    const restored = openDatabase(path.join(target, 'metadata.db'), { migrate: false });
    try {
      const row = restored.prepare('SELECT note FROM probe WHERE id=1').get();
      assert.equal(row.note, 'mirror row');
    } finally {
      closeDatabase(restored);
    }
  } finally {
    closeDatabase(db);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-BKP-218-19: a cleaned run backs up and restores as usable (cleaned, not tampered)', () => {
  const { dir, data, folder } = makeDataDir();
  cleanRunEvidence(folder);
  const { backupDir } = createBackup({ dataDir: data, outDir: path.join(dir, 'backups') });
  assert.equal(verifyBackup(backupDir).ok, true);
  const target = path.join(dir, 'restored');
  restoreBackup({ backupDir, targetDir: target });
  const verdict = verifyEvidence(path.join(target, 'runs', RUN_ID));
  assert.equal(verdict.verified, true);
  assert.ok(verdict.cleaned.length > 0, 'the cleaning record travels with the backup');
  assert.ok(fs.existsSync(path.join(target, 'runs', RUN_ID, 'events.jsonl')), 'the audit trail survives');
  fs.rmSync(dir, { recursive: true, force: true });
});