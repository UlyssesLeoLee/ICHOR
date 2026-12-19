/**
 * ATS-218 -- the backup/restore/retention CLIs: the integration tests.
 *
 * The commands run as REAL processes against REAL data directories: the
 * exit codes and the output are the contract an operator scripts against.
 * The retention cases extend (never replace) the ATS-209 CLI contract in
 * tests/evidence-cli.test.mjs, which stays green.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { buildManifest } from '../server/evidence/manifest.mjs';
import { storeBlob, storeDirOf, blobPath } from '../server/evidence/store.mjs';
import { evidenceIndexOf, indexRunEvidence } from '../server/evidence/dedup.mjs';
import { acquireBridgeLock, releaseBridgeLock, lockPath } from '../server/core.mjs';
import { BACKUP_DIR_PREFIX, BACKUP_TMP_PREFIX } from '../server/evidence/backup.mjs';

const root = path.resolve(import.meta.dirname, '..');
const BACKUP_CLI = path.join(root, 'tools', 'backup_state.mjs');
const RESTORE_CLI = path.join(root, 'tools', 'restore_state.mjs');
const RETENTION_CLI = path.join(root, 'tools', 'evidence_retention.mjs');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ats218-cli-'));
const digestOf = (text) => crypto.createHash('sha256').update(text).digest('hex');
const EXPIRED_ID = 'run_1_0000000000000000000000a1';
const LIVE_ID = 'run_1_0000000000000000000000b2';

function cli(tool, ...args) {
  const r = spawnSync(process.execPath, [tool, ...args], { encoding: 'utf8', cwd: root });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

/** A run folder with real evidence and a real manifest. */
function makeRunFolder(dataDir, runId, content, finishedAt) {
  const folder = path.join(dataDir, 'runs', runId);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'report.json'), content);
  fs.writeFileSync(path.join(folder, 'events.jsonl'), '{"seq":1}\n');
  const run = { id: runId, status: 'passed', createdAt: finishedAt, finishedAt };
  fs.writeFileSync(path.join(folder, 'manifest.json'), JSON.stringify(buildManifest(run, folder)));
  return folder;
}

/** A data directory with one finished run and a reference-only credential index. */
function makeDataDir() {
  const dir = tmp();
  const data = path.join(dir, 'data');
  const content = '{"ok":true}';
  makeRunFolder(data, LIVE_ID, content, '2026-12-01T00:00:00.000Z');
  fs.writeFileSync(path.join(data, 'state.json'), JSON.stringify({
    schema: 1, projects: [],
    runs: [{ id: LIVE_ID, status: 'passed', createdAt: '2026-12-01T00:00:00.000Z', finishedAt: '2026-12-01T00:00:00.000Z', artifacts: [{ file: 'report.json', size: content.length, sha256: digestOf(content) }] }],
  }, null, 2));
  fs.writeFileSync(path.join(data, 'credentials.json'), JSON.stringify({
    version: 'credential-store/v1',
    credentials: [{ id: 'cred_000000000000000000000001', name: 'token', provider: 'openai', target: 'ATS:ai-test-studio:cred_000000000000000000000001', fingerprint: 'abcd1234' }],
  }));
  return { dir, data };
}

const committed = (outDir) => fs.existsSync(outDir) ? fs.readdirSync(outDir).filter((n) => n.startsWith(BACKUP_DIR_PREFIX)) : [];

test('IT-CLI-218-01: the backup CLI commits a backup and logs no file content', () => {
  const { dir, data } = makeDataDir();
  const out = path.join(dir, 'backups');
  const r = cli(BACKUP_CLI, '--data-dir', data, '--out', out);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(committed(out).length, 1);
  const backupDir = path.join(out, committed(out)[0]);
  assert.ok(fs.existsSync(path.join(backupDir, 'backup-manifest.json')));
  assert.ok(fs.existsSync(path.join(backupDir, 'data', 'state.json')));
  // The log carries paths and counts, never the archived bytes.
  assert.ok(!r.stdout.includes('{"ok":true}'), 'the report content must not be logged');
  assert.ok(!r.stdout.includes('credential-store/v1'), 'the credential index content must not be logged');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('IT-CLI-218-02: the backup CLI refuses while a live process holds the lock (exit 3)', () => {
  const { dir, data } = makeDataDir();
  const lock = lockPath(data);
  acquireBridgeLock(lock);
  try {
    const r = cli(BACKUP_CLI, '--data-dir', data, '--out', path.join(dir, 'backups'));
    assert.equal(r.status, 3, r.stderr);
    assert.match(r.stderr, /Bridge is running/);
    assert.deepEqual(committed(path.join(dir, 'backups')), []);
  } finally {
    releaseBridgeLock(lock);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('IT-CLI-218-03: the backup CLI reports a corrupt state and usage errors', () => {
  const { dir, data } = makeDataDir();
  fs.writeFileSync(path.join(data, 'state.json'), '{not json');
  const corrupt = cli(BACKUP_CLI, '--data-dir', data, '--out', path.join(dir, 'backups'));
  assert.equal(corrupt.status, 1);
  assert.match(corrupt.stderr, /state\.json/);
  assert.equal(cli(BACKUP_CLI, '--data-dir', data).status, 2, 'missing --out is a usage error');
  assert.equal(cli(BACKUP_CLI, '--nonsense').status, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('IT-CLI-218-04: a plaintext credential index refuses the backup; the value never reaches the log', () => {
  const { dir, data } = makeDataDir();
  const secret = 'PLAINTEXT-SECRET-7d2f9';
  fs.writeFileSync(path.join(data, 'credentials.json'), JSON.stringify({
    version: 'credential-store/v1',
    credentials: [{ id: 'cred_000000000000000000000002', secret }],
  }));
  const r = cli(BACKUP_CLI, '--data-dir', data, '--out', path.join(dir, 'backups'));
  assert.equal(r.status, 1);
  assert.ok(!r.stdout.includes(secret), 'stdout must not carry the secret');
  assert.ok(!r.stderr.includes(secret), 'stderr must not carry the secret');
  assert.match(r.stderr, /cred_000000000000000000000002/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('IT-CLI-218-05: restore --dry-run verifies and writes nothing', () => {
  const { dir, data } = makeDataDir();
  const out = path.join(dir, 'backups');
  cli(BACKUP_CLI, '--data-dir', data, '--out', out);
  const target = path.join(dir, 'restored');
  const r = cli(RESTORE_CLI, '--backup', out, '--target', target, '--dry-run');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /dry-run/);
  assert.equal(fs.existsSync(target), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('IT-CLI-218-06: the restore CLI reproduces the run records in an isolated directory', () => {
  const { dir, data } = makeDataDir();
  const out = path.join(dir, 'backups');
  cli(BACKUP_CLI, '--data-dir', data, '--out', out);
  const target = path.join(dir, 'restored');
  const r = cli(RESTORE_CLI, '--backup', out, '--target', target);
  assert.equal(r.status, 0, r.stderr);
  const before = JSON.parse(fs.readFileSync(path.join(data, 'state.json'), 'utf8'));
  const after = JSON.parse(fs.readFileSync(path.join(target, 'state.json'), 'utf8'));
  assert.deepEqual(after.runs, before.runs);
  assert.equal(
    fs.readFileSync(path.join(target, 'runs', LIVE_ID, 'report.json'), 'utf8'),
    fs.readFileSync(path.join(data, 'runs', LIVE_ID, 'report.json'), 'utf8')
  );
  fs.rmSync(dir, { recursive: true, force: true });
});

test('IT-CLI-218-07: a non-empty target is refused; --replace preserves the old data aside', () => {
  const { dir, data } = makeDataDir();
  const out = path.join(dir, 'backups');
  cli(BACKUP_CLI, '--data-dir', data, '--out', out);
  const target = path.join(dir, 'restored');
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'sentinel.txt'), 'OLD DATA');
  const refused = cli(RESTORE_CLI, '--backup', out, '--target', target);
  assert.equal(refused.status, 1);
  assert.equal(fs.readFileSync(path.join(target, 'sentinel.txt'), 'utf8'), 'OLD DATA');
  const replaced = cli(RESTORE_CLI, '--backup', out, '--target', target, '--replace');
  assert.equal(replaced.status, 0, replaced.stderr);
  const aside = replaced.stdout.match(/^aside\s*: (.+)$/m)?.[1];
  assert.ok(aside, 'the aside path is printed');
  assert.equal(fs.readFileSync(path.join(aside, 'sentinel.txt'), 'utf8'), 'OLD DATA');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('IT-CLI-218-08: a target held by a live Bridge is refused (exit 3)', () => {
  const { dir, data } = makeDataDir();
  const out = path.join(dir, 'backups');
  cli(BACKUP_CLI, '--data-dir', data, '--out', out);
  const target = path.join(dir, 'restored');
  fs.mkdirSync(target, { recursive: true });
  const lock = lockPath(target);
  acquireBridgeLock(lock);
  try {
    const r = cli(RESTORE_CLI, '--backup', out, '--target', target, '--replace');
    assert.equal(r.status, 3, r.stderr);
    assert.match(r.stderr, /running Bridge/);
  } finally {
    releaseBridgeLock(lock);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('IT-CLI-218-09: an ambiguous parent and an interrupted tree are refused', () => {
  const { dir, data } = makeDataDir();
  const out = path.join(dir, 'backups');
  cli(BACKUP_CLI, '--data-dir', data, '--out', out);
  cli(BACKUP_CLI, '--data-dir', data, '--out', out);
  const ambiguous = cli(RESTORE_CLI, '--backup', out, '--target', path.join(dir, 'restored'));
  assert.equal(ambiguous.status, 1);
  assert.match(ambiguous.stderr, /ambiguous/);
  assert.match(ambiguous.stderr, /candidate/);
  const tmpTree = path.join(dir, `${BACKUP_TMP_PREFIX}123-x`);
  fs.mkdirSync(tmpTree, { recursive: true });
  const interrupted = cli(RESTORE_CLI, '--backup', tmpTree, '--target', path.join(dir, 'restored'));
  assert.equal(interrupted.status, 1);
  assert.match(interrupted.stderr, /interrupted/);
  assert.equal(fs.existsSync(path.join(dir, 'restored')), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('IT-CLI-218-10: a partial backup is refused with the file named; the target stays untouched', () => {
  const { dir, data } = makeDataDir();
  const out = path.join(dir, 'backups');
  cli(BACKUP_CLI, '--data-dir', data, '--out', out);
  const backupDir = path.join(out, committed(out)[0]);
  fs.rmSync(path.join(backupDir, 'data', 'runs', LIVE_ID, 'report.json'));
  const target = path.join(dir, 'restored');
  const r = cli(RESTORE_CLI, '--backup', backupDir, '--target', target);
  assert.equal(r.status, 1);
  assert.match(r.stderr, new RegExp(`missing: runs/${LIVE_ID}/report\\.json`));
  assert.equal(fs.existsSync(target), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

/**
 * A data directory where a LIVE run and an EXPIRED run share one digest,
 * the store blob is an independent copy (nlink==1), and the dedup index
 * records the expired run as the authoritative copy.
 */
function makeSharedDataDir() {
  const dir = tmp();
  const data = path.join(dir, 'data');
  const shared = 'shared evidence bytes';
  const expiredOnly = 'expired only bytes';
  makeRunFolder(data, EXPIRED_ID, shared, '2020-01-01T00:00:00.000Z');
  makeRunFolder(data, LIVE_ID, shared, new Date().toISOString());
  fs.writeFileSync(path.join(data, 'runs', EXPIRED_ID, 'old.json'), expiredOnly);
  const stored = storeBlob(storeDirOf(data), path.join(data, 'runs', EXPIRED_ID, 'report.json'), digestOf(shared));
  const expiredRun = {
    id: EXPIRED_ID, status: 'passed', createdAt: '2020-01-01T00:00:00.000Z', finishedAt: '2020-01-01T00:00:00.000Z',
    artifacts: [
      { file: 'report.json', size: shared.length, sha256: digestOf(shared) },
      { file: 'old.json', size: expiredOnly.length, sha256: digestOf(expiredOnly) },
    ],
  };
  const liveRun = {
    id: LIVE_ID, status: 'passed', createdAt: new Date().toISOString(), finishedAt: new Date().toISOString(),
    artifacts: [{ file: 'report.json', size: shared.length, sha256: digestOf(shared) }],
  };
  const state = { schema: 1, projects: [], runs: [expiredRun, liveRun] };
  const index = evidenceIndexOf(state);
  indexRunEvidence(index, expiredRun, expiredRun.artifacts);
  indexRunEvidence(index, liveRun, liveRun.artifacts);
  fs.writeFileSync(path.join(data, 'state.json'), JSON.stringify(state, null, 2));
  return { dir, data, blob: stored.path, sharedDigest: digestOf(shared), expiredOnlyDigest: digestOf(expiredOnly) };
}

test('IT-CLI-218-11: clean protects the referenced blob, converges the index, keeps the run records', () => {
  const { dir, data, blob, sharedDigest, expiredOnlyDigest } = makeSharedDataDir();
  const statePath = path.join(data, 'state.json');
  const runsBefore = JSON.stringify(JSON.parse(fs.readFileSync(statePath, 'utf8')).runs);
  const r = cli(RETENTION_CLI, 'clean', '--data-dir', data, '--days', '30', '--yes');
  assert.equal(r.status, 0, r.stderr);
  // The referenced blob survives and the protection is NAMED.
  assert.equal(fs.existsSync(blob), true, 'a blob referenced by a live run must not be removed');
  assert.match(r.stdout, new RegExp(`protected: ${sharedDigest}`));
  assert.match(r.stdout, /store: protected 1 referenced blob\(s\)/);
  // The expired evidence is gone; the live evidence is untouched.
  assert.equal(fs.existsSync(path.join(data, 'runs', EXPIRED_ID, 'report.json')), false);
  assert.equal(fs.existsSync(path.join(data, 'runs', LIVE_ID, 'report.json')), true);
  // The run records are byte-identical; only the index converged.
  const after = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  assert.equal(JSON.stringify(after.runs), runsBefore);
  assert.equal(after.evidenceIndex.entries[sharedDigest].runId, LIVE_ID, 'the live copy is promoted');
  assert.equal(after.evidenceIndex.entries[expiredOnlyDigest], undefined, 'the expired-only reference is removed');
  assert.match(r.stdout, /index: removed 1 expired dedup reference\(s\), promoted 1/);
  // The journal carries the boundary decision.
  const journal = cli(RETENTION_CLI, 'journal', '--data-dir', data);
  assert.equal(journal.status, 0);
  assert.match(journal.stdout, /boundary: removed 1 dedup reference\(s\), promoted 1, protected 1 blob\(s\)/);
  // A second clean is a no-op on the state file (idempotent convergence).
  const bytesBefore = fs.readFileSync(statePath, 'utf8');
  const second = cli(RETENTION_CLI, 'clean', '--data-dir', data, '--days', '30', '--yes');
  assert.equal(second.status, 0, second.stderr);
  assert.equal(fs.readFileSync(statePath, 'utf8'), bytesBefore);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('IT-CLI-218-12: clean --dry-run writes neither the index nor the journal', () => {
  const { dir, data, blob } = makeSharedDataDir();
  const statePath = path.join(data, 'state.json');
  const before = fs.readFileSync(statePath, 'utf8');
  const r = cli(RETENTION_CLI, 'clean', '--data-dir', data, '--days', '30', '--dry-run');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /dry run: nothing was removed/);
  assert.equal(fs.readFileSync(statePath, 'utf8'), before);
  assert.equal(fs.existsSync(path.join(data, 'evidence-retention-journal.jsonl')), false);
  assert.equal(fs.existsSync(blob), true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('IT-CLI-218-13: verify names a tampered store blob (exit 1)', () => {
  const { dir, data, blob, sharedDigest } = makeSharedDataDir();
  fs.writeFileSync(blob, 'TAMPERED STORE BYTES');
  const r = cli(RETENTION_CLI, 'verify', '--data-dir', data);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /store tampered: /);
  assert.ok(r.stdout.includes(blob), 'the blob path is named');
  assert.ok(r.stdout.includes(sharedDigest), 'the expected digest is named');
  assert.ok(r.stdout.includes(digestOf('TAMPERED STORE BYTES')), 'the actual digest is named');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('IT-CLI-218-14: verify names a misdeleted blob together with its referencing run/file (exit 1)', () => {
  const { dir, data, blob, sharedDigest } = makeSharedDataDir();
  // The misdeletion: the store blob AND the live run's copy are gone, with
  // no cleaning record to explain it.
  fs.rmSync(blob);
  fs.rmSync(path.join(data, 'runs', LIVE_ID, 'report.json'));
  const r = cli(RETENTION_CLI, 'verify', '--data-dir', data);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /missing: report\.json/);
  assert.match(r.stdout, /store missing: /);
  assert.ok(r.stdout.includes(blobPath(storeDirOf(data), sharedDigest)), 'the expected blob path is named');
  assert.ok(r.stdout.includes(`${LIVE_ID}:report.json`), 'the referencer is named');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('IT-CLI-218-15: a real killed backup leaves no usable backup; restore refuses the leftover', async () => {
  const dir = tmp();
  const data = path.join(dir, 'data');
  const runId = 'run_1_0000000000000000000000c3';
  const folder = path.join(data, 'runs', runId);
  fs.mkdirSync(folder, { recursive: true });
  // A large evidence tree widens the copy window so the kill lands mid-copy.
  const block = Buffer.alloc(2 * 1024 * 1024, 'x');
  for (let i = 0; i < 48; i++) fs.writeFileSync(path.join(folder, `blob-${i}.bin`), block);
  fs.writeFileSync(path.join(folder, 'events.jsonl'), '{"seq":1}\n');
  const run = { id: runId, status: 'passed', createdAt: '2026-12-01T00:00:00.000Z', finishedAt: '2026-12-01T00:00:00.000Z' };
  fs.writeFileSync(path.join(folder, 'manifest.json'), JSON.stringify(buildManifest(run, folder)));
  fs.writeFileSync(path.join(data, 'state.json'), JSON.stringify({ schema: 1, projects: [], runs: [run] }));
  const out = path.join(dir, 'backups');
  fs.mkdirSync(out, { recursive: true });
  const child = spawn(process.execPath, [BACKUP_CLI, '--data-dir', data, '--out', out], { cwd: root, stdio: 'ignore' });
  const closed = new Promise((resolve) => child.on('close', resolve));
  // Wait for the temp tree to appear, then kill mid-copy.
  let seen = false;
  for (let i = 0; i < 2000; i++) {
    if (fs.readdirSync(out).some((n) => n.startsWith(BACKUP_TMP_PREFIX))) { seen = true; break; }
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.equal(seen, true, 'the temp tree must appear before the kill');
  child.kill();
  await closed;
  assert.deepEqual(committed(out), [], 'a killed backup must not leave a committed backup');
  const leftovers = fs.readdirSync(out).filter((n) => n.startsWith(BACKUP_TMP_PREFIX));
  assert.ok(leftovers.length >= 1, 'the interrupted temp tree is the only leftover');
  const r = cli(RESTORE_CLI, '--backup', out, '--target', path.join(dir, 'restored'));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /interrupted/);
  assert.equal(fs.existsSync(path.join(dir, 'restored')), false);
  fs.rmSync(dir, { recursive: true, force: true });
});