/**
 * ATS-218 -- the retention BOUNDARY: the unit tests.
 *
 * The ATS-209 cleaner keeps its contract (its own 76+33 tests stay green);
 * these cases pin the three properties ATS-218 adds:
 *
 *   * a blob REFERENCED by a live run is never silently removed, even when
 *     the file system reports one link;
 *   * the dedup index converges with the cleaning without touching any run
 *     record;
 *   * a tampered or misdeleted store blob is detected and NAMED.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  liveEvidenceReferences, pruneStoreProtected, pruneEvidenceIndex, verifyStoreIntegrity,
  cleanExpiredEvidence,
} from '../server/evidence/retention.mjs';
import { buildManifest, MANIFEST_FILENAME } from '../server/evidence/manifest.mjs';
import { storeBlob, storeDirOf, blobPath, storeBytes } from '../server/evidence/store.mjs';
import { evidenceIndexOf, indexRunEvidence, emptyEvidenceIndex } from '../server/evidence/dedup.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ats218-retention-'));
const digestOf = (text) => crypto.createHash('sha256').update(text).digest('hex');
const EXPIRED_ID = 'run_1_0000000000000000000000a1';
const LIVE_ID = 'run_1_0000000000000000000000b2';

/** A run folder with real evidence and a real manifest. */
function makeRunFolder(dataDir, runId, content) {
  const folder = path.join(dataDir, 'runs', runId);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'report.json'), content);
  fs.writeFileSync(path.join(folder, 'events.jsonl'), '{"seq":1}\n');
  fs.writeFileSync(path.join(folder, 'stdout.log'), 'output\n');
  const run = { id: runId, status: 'passed', createdAt: '2026-12-01T00:00:00.000Z', finishedAt: '2026-12-01T00:00:00.000Z' };
  fs.writeFileSync(path.join(folder, MANIFEST_FILENAME), JSON.stringify(buildManifest(run, folder)));
  return folder;
}

const folderOf = (dataDir) => (run) => path.join(dataDir, 'runs', run.id);

test('UT-RET-218-01: a referenced blob with one link survives the prune and is NAMED', () => {
  const dir = tmp();
  const content = 'shared evidence bytes';
  const digest = digestOf(content);
  makeRunFolder(dir, LIVE_ID, content);
  // The store copy is an INDEPENDENT file (no hard link): nlink == 1, exactly
  // the case where the ATS-209 link-count prune would silently delete it.
  const stored = storeBlob(storeDirOf(dir), path.join(dir, 'runs', LIVE_ID, 'report.json'), digest);
  assert.equal(stored.stored, true);
  assert.equal(fs.statSync(stored.path).nlink, 1);
  // An unreferenced blob: the prune must still remove it.
  const orphan = storeBlob(storeDirOf(dir), (() => {
    const f = path.join(dir, 'orphan.bin');
    fs.writeFileSync(f, 'orphan bytes');
    return f;
  })(), digestOf('orphan bytes'));
  const runs = [{ id: LIVE_ID, status: 'passed', finishedAt: new Date().toISOString() }];
  const referenced = liveEvidenceReferences(runs, folderOf(dir), new Set());
  assert.ok(referenced.has(digest), 'the live run references the digest');
  const result = pruneStoreProtected(storeDirOf(dir), referenced);
  assert.equal(fs.existsSync(stored.path), true, 'the referenced blob must survive');
  assert.equal(fs.existsSync(orphan.path), false, 'the unreferenced blob is removed');
  assert.equal(result.protected.length, 1);
  assert.equal(result.protected[0].digest, digest);
  assert.ok(result.protected[0].referencedBy.some((r) => r.runId === LIVE_ID), 'the protection names its referencer');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-RET-218-02: a blob referenced only by EXPIRED runs is removed (ATS-209 contract)', () => {
  const dir = tmp();
  const content = 'expired evidence bytes';
  const digest = digestOf(content);
  makeRunFolder(dir, EXPIRED_ID, content);
  const stored = storeBlob(storeDirOf(dir), path.join(dir, 'runs', EXPIRED_ID, 'report.json'), digest);
  const runs = [{ id: EXPIRED_ID, status: 'passed', finishedAt: '2020-01-01T00:00:00.000Z' }];
  const expiredIds = new Set([EXPIRED_ID]);
  const referenced = liveEvidenceReferences(runs, folderOf(dir), expiredIds);
  assert.equal(referenced.has(digest), false, 'an expired reference does not protect');
  const result = pruneStoreProtected(storeDirOf(dir), referenced);
  assert.equal(fs.existsSync(stored.path), false);
  assert.deepEqual(result.removed, [digest]);
  assert.equal(result.protected.length, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-RET-218-03: liveEvidenceReferences unions the record and the manifest, skips expired runs', () => {
  const dir = tmp();
  const content = 'evidence';
  const digest = digestOf(content);
  makeRunFolder(dir, LIVE_ID, content);
  makeRunFolder(dir, EXPIRED_ID, content);
  const runs = [
    // The record carries an artifact the manifest does not (a re-scan).
    { id: LIVE_ID, status: 'passed', finishedAt: new Date().toISOString(), artifacts: [{ file: 'extra.json', sha256: digestOf('extra'), size: 5 }] },
    { id: EXPIRED_ID, status: 'passed', finishedAt: '2020-01-01T00:00:00.000Z' },
  ];
  const referenced = liveEvidenceReferences(runs, folderOf(dir), new Set([EXPIRED_ID]));
  assert.ok(referenced.has(digest), 'the manifest reference is taken');
  assert.ok(referenced.has(digestOf('extra')), 'the record reference is taken');
  assert.ok(referenced.get(digest).every((r) => r.runId === LIVE_ID), 'the expired run is excluded');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-RET-218-04: pruneEvidenceIndex removes all-expired entries, promotes live copies, keeps live ones', () => {
  const index = emptyEvidenceIndex();
  const dAll = 'a'.repeat(64);
  const dMixed = 'b'.repeat(64);
  const dLive = 'c'.repeat(64);
  index.entries[dAll] = { digest: dAll, runId: EXPIRED_ID, file: 'report.json', size: 10, copies: 2, duplicates: [{ runId: 'run_1_0000000000000000000000a2', file: 'report.json', size: 10 }] };
  index.entries[dMixed] = { digest: dMixed, runId: EXPIRED_ID, file: 'report.json', size: 20, copies: 2, duplicates: [{ runId: LIVE_ID, file: 'report.json', size: 20 }] };
  index.entries[dLive] = { digest: dLive, runId: LIVE_ID, file: 'report.json', size: 30, copies: 2, duplicates: [{ runId: EXPIRED_ID, file: 'report.json', size: 30 }] };
  const before = JSON.stringify(index);
  const result = pruneEvidenceIndex(index, new Set([EXPIRED_ID, 'run_1_0000000000000000000000a2']));
  // The input is not mutated.
  assert.equal(JSON.stringify(index), before);
  assert.deepEqual(result.removed, [dAll]);
  assert.equal(result.index.entries[dAll], undefined);
  // The mixed entry promotes the live copy.
  assert.deepEqual(result.promoted, [{ digest: dMixed, from: EXPIRED_ID, to: LIVE_ID }]);
  assert.equal(result.index.entries[dMixed].runId, LIVE_ID);
  assert.equal(result.index.entries[dMixed].copies, 1);
  assert.deepEqual(result.index.entries[dMixed].duplicates, []);
  // The live entry keeps its authoritative copy and drops the expired duplicate.
  assert.equal(result.index.entries[dLive].runId, LIVE_ID);
  assert.equal(result.index.entries[dLive].copies, 1);
  assert.deepEqual(result.index.entries[dLive].duplicates, []);
});

test('UT-RET-218-05: verifyStoreIntegrity names a tampered blob with both digests', () => {
  const dir = tmp();
  const content = 'blob content';
  const digest = digestOf(content);
  const f = path.join(dir, 'src.bin');
  fs.writeFileSync(f, content);
  const stored = storeBlob(storeDirOf(dir), f, digest);
  // The tamper: the blob is rewritten in place.
  fs.writeFileSync(stored.path, 'TAMPERED');
  const result = verifyStoreIntegrity(storeDirOf(dir), new Map());
  assert.equal(result.ok, false);
  assert.equal(result.tampered.length, 1);
  assert.equal(result.tampered[0].blob, stored.path);
  assert.equal(result.tampered[0].expected, digest);
  assert.equal(result.tampered[0].actual, digestOf('TAMPERED'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-RET-218-06: verifyStoreIntegrity names a misdeleted blob and its referencers; a gap is informational', () => {
  const dir = tmp();
  const digest = digestOf('gone');
  const blob = blobPath(storeDirOf(dir), digest);
  // missing: the store blob is gone AND the run copy is gone.
  const refsMissing = new Map([[digest, [{ runId: LIVE_ID, file: 'report.json', present: false }]]]);
  let result = verifyStoreIntegrity(storeDirOf(dir), refsMissing);
  assert.equal(result.ok, false);
  assert.equal(result.missing.length, 1);
  assert.equal(result.missing[0].blob, blob);
  assert.ok(result.missing[0].referencedBy.some((r) => r.runId === LIVE_ID && r.file === 'report.json'));
  // gap: the run copy is still present -- the evidence is available.
  const refsGap = new Map([[digest, [{ runId: LIVE_ID, file: 'report.json', present: true }]]]);
  result = verifyStoreIntegrity(storeDirOf(dir), refsGap);
  assert.equal(result.ok, true);
  assert.equal(result.gaps.length, 1);
  assert.equal(result.missing.length, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-RET-218-07: cleaning plus index convergence leaves the run records and the audit trail byte-identical', () => {
  const dir = tmp();
  const shared = 'shared bytes';
  const expiredOnly = 'expired only bytes';
  makeRunFolder(dir, EXPIRED_ID, shared);
  makeRunFolder(dir, LIVE_ID, shared);
  fs.writeFileSync(path.join(dir, 'runs', EXPIRED_ID, 'old.json'), expiredOnly);
  const expiredRun = {
    id: EXPIRED_ID, status: 'passed',
    createdAt: '2020-01-01T00:00:00.000Z', finishedAt: '2020-01-01T00:00:00.000Z',
    summary: { total: 1 }, attempts: [{ uid: 'att_1_000000000000000000000000' }], events: [{ seq: 1 }, { seq: 2 }],
    artifacts: [{ file: 'report.json', sha256: digestOf(shared), size: shared.length }, { file: 'old.json', sha256: digestOf(expiredOnly), size: expiredOnly.length }],
  };
  const liveRun = {
    id: LIVE_ID, status: 'passed', finishedAt: new Date().toISOString(),
    artifacts: [{ file: 'report.json', sha256: digestOf(shared), size: shared.length }],
  };
  const state = { schema: 1, projects: [], runs: [expiredRun, liveRun] };
  const index = evidenceIndexOf(state);
  indexRunEvidence(index, expiredRun, expiredRun.artifacts);
  indexRunEvidence(index, liveRun, liveRun.artifacts);
  const runsBefore = JSON.stringify(state.runs);
  const eventsBefore = fs.readFileSync(path.join(dir, 'runs', EXPIRED_ID, 'events.jsonl'), 'utf8');
  const manifestBefore = fs.readFileSync(path.join(dir, 'runs', EXPIRED_ID, MANIFEST_FILENAME), 'utf8');
  // The cleaning (ATS-209, unchanged) plus the boundary convergence.
  const result = cleanExpiredEvidence({ runs: state.runs, folderOf: folderOf(dir), days: 30, now: Date.now() });
  assert.equal(result.ok, true);
  const expiredIds = new Set(result.expired.map((e) => e.runId));
  const converged = pruneEvidenceIndex(index, expiredIds);
  state.evidenceIndex = converged.index;
  // The run records are byte-identical.
  assert.equal(JSON.stringify(state.runs), runsBefore);
  // The audit trail and the manifest survive.
  assert.equal(fs.readFileSync(path.join(dir, 'runs', EXPIRED_ID, 'events.jsonl'), 'utf8'), eventsBefore);
  assert.equal(fs.readFileSync(path.join(dir, 'runs', EXPIRED_ID, MANIFEST_FILENAME), 'utf8'), manifestBefore);
  // The expired-only digest is gone; the shared digest is promoted to the live run.
  assert.ok(converged.removed.includes(digestOf(expiredOnly)));
  assert.equal(state.evidenceIndex.entries[digestOf(shared)].runId, LIVE_ID);
  // The live run's evidence is untouched.
  assert.equal(fs.existsSync(path.join(dir, 'runs', LIVE_ID, 'report.json')), true);
  assert.equal(fs.existsSync(path.join(dir, 'runs', EXPIRED_ID, 'report.json')), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-RET-218-08: pruneStoreProtected on an empty or absent store is a no-op', () => {
  const dir = tmp();
  const result = pruneStoreProtected(storeDirOf(dir), new Map());
  assert.deepEqual(result.removed, []);
  assert.deepEqual(result.protected, []);
  assert.equal(result.bytesFreed, 0);
  assert.equal(storeBytes(storeDirOf(dir)), 0);
  fs.rmSync(dir, { recursive: true, force: true });
});