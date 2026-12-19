/**
 * ATS-604 -- the mobile evidence archive: the UNIT tests.
 *
 * Real filesystem, synthetic bytes: a real PNG signature, a real view
 * hierarchy XML, a text log, a binary video stand-in. No device, no
 * mocks -- the properties under test are properties of the archive on
 * disk. The existing evidence modules are used READ-ONLY.
 *
 * Design: docs/52-ATS604-MOBILE-EVIDENCE.md.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  MOBILE_ARCHIVE_SIDECAR,
  MOBILE_EVIDENCE_KINDS,
  MobileArchiveError,
  archiveMobileEvidence,
  engineOf,
  sanitiseMobileEvidenceName,
  surfaceOf,
} from '../server/evidence/mobile-archive.mjs';
import {
  MANIFEST_FILENAME,
  MAX_EVIDENCE_BYTES,
  buildManifest,
  sha256Of,
  sha256OfFile,
  verifyEvidence,
} from '../server/evidence/manifest.mjs';
import { blobPath, storeDirOf } from '../server/evidence/store.mjs';
import { copiesOf, emptyEvidenceIndex } from '../server/evidence/dedup.mjs';

/** A minimal but REAL PNG: the 8-byte signature plus an IEND chunk. */
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('0000000049454e44ae426082', 'hex'),
]);
const HIERARCHY = '<?xml version="1.0" encoding="UTF-8"?><hierarchy rotation="0"><node index="0" text="登录" resource-id="com.ichor.smoke:id/login" bounds="[0,0][1080,2400]"/></hierarchy>';
const LOG = '12-19 10:00:00.000 I/SmokeApp( 1234): screen shown\n';
const VIDEO = Buffer.from('000000206674797069736f6d', 'hex'); // an mp4 ftyp box stand-in

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats604-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const run = (id, extra = {}) => ({
  id, projectUid: 'proj-1', status: 'failed', runner: 'android',
  startedAt: '2026-12-19T10:00:00.000Z', finishedAt: '2026-12-19T10:00:05.000Z',
  attempts: [{ testUid: 'TC-001', retry: 0, status: 'failed', duration: 5000 }],
  ...extra,
});

function fourArtifacts() {
  return [
    { kind: 'screenshot', name: 'step-1', data: PNG, testUid: 'TC-001', attempt: 0, stepIndex: 1 },
    { kind: 'video', name: 'flow', data: VIDEO, testUid: 'TC-001', attempt: 0 },
    { kind: 'log', name: 'logcat', data: LOG, testUid: 'TC-001', attempt: 0 },
    { kind: 'hierarchy', name: 'step-2-failure', data: HIERARCHY, testUid: 'TC-001', attempt: 0, stepIndex: 2 },
  ];
}

test('UT-ATS604-001: all four kinds land under mobile/<kind>/ and the manifest carries their SHA-256', (t) => {
  const root = tmpRoot(t);
  const folder = path.join(root, 'runs', 'run-m1');
  const result = archiveMobileEvidence({ run: run('run-m1'), folder, artifacts: fourArtifacts() });
  assert.equal(result.ok, true);
  for (const a of result.archived) {
    assert.ok(a.file.startsWith(`mobile/${a.kind}/`), a.file);
    assert.ok(fs.existsSync(path.join(folder, a.file)));
    assert.equal(a.sha256, sha256OfFile(path.join(folder, a.file)));
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(folder, MANIFEST_FILENAME), 'utf8'));
  assert.equal(manifest.runId, 'run-m1');
  assert.equal(manifest.runner, 'android');
  for (const a of result.archived) {
    const entry = manifest.artifacts.find((e) => e.file === a.file);
    assert.ok(entry, `${a.file} is in the manifest`);
    assert.match(entry.sha256, /^[0-9a-f]{64}$/);
    assert.equal(entry.sha256, a.sha256);
  }
  const verdict = verifyEvidence(folder);
  assert.equal(verdict.verified, true, JSON.stringify(verdict, null, 2));
});

test('UT-ATS604-002: the hierarchy is FIRST-CLASS -- same path, sidecar binds it to the Test/Attempt', (t) => {
  const root = tmpRoot(t);
  const folder = path.join(root, 'runs', 'run-m2');
  const result = archiveMobileEvidence({ run: run('run-m2'), folder, artifacts: fourArtifacts() });
  const sidecar = JSON.parse(fs.readFileSync(path.join(folder, MOBILE_ARCHIVE_SIDECAR), 'utf8'));
  assert.equal(sidecar.runId, 'run-m2');
  assert.equal(sidecar.engine, 'mobile');
  const h = sidecar.files.find((f) => f.kind === 'hierarchy');
  assert.ok(h, 'the hierarchy is archived, not an optional attachment');
  assert.equal(h.testUid, 'TC-001');
  assert.equal(h.attempt, 0);
  assert.equal(h.stepIndex, 2);
  assert.equal(h.sha256, sha256Of(Buffer.from(HIERARCHY, 'utf8')));
  // The sidecar itself is evidence: it is in the manifest too.
  assert.ok(result.manifest.artifacts.some((e) => e.file === MOBILE_ARCHIVE_SIDECAR));
});

test('UT-ATS604-003: the kind set is CLOSED -- an unknown kind is refused', (t) => {
  const root = tmpRoot(t);
  assert.throws(
    () => archiveMobileEvidence({ run: run('run-m3'), folder: path.join(root, 'r3'), artifacts: [{ kind: 'trace', name: 'x', data: PNG }] }),
    (e) => e instanceof MobileArchiveError && e.code === 'MOBILE_ARCHIVE_KIND_INVALID',
  );
  assert.deepEqual([...MOBILE_EVIDENCE_KINDS], ['screenshot', 'video', 'log', 'hierarchy']);
});

test('UT-ATS604-004: names are sanitised -- traversal and separators refused, default extension added', () => {
  for (const bad of ['../evil.png', 'a/b.png', 'a\\b.png', '..', 'C:/evil.png', '/abs.png', 'x\u0000y', '']) {
    assert.throws(() => sanitiseMobileEvidenceName(bad, 'screenshot'), (e) => e.code === 'MOBILE_ARCHIVE_NAME_INVALID', JSON.stringify(bad));
  }
  assert.equal(sanitiseMobileEvidenceName('shot', 'screenshot'), 'shot.png');
  assert.equal(sanitiseMobileEvidenceName('flow', 'video'), 'flow.mp4');
  assert.equal(sanitiseMobileEvidenceName('logcat', 'log'), 'logcat.log');
  assert.equal(sanitiseMobileEvidenceName('tree', 'hierarchy'), 'tree.xml');
  assert.equal(sanitiseMobileEvidenceName('already.png', 'screenshot'), 'already.png');
});

test('UT-ATS604-005: identical bytes across two runs are stored ONCE and hard-linked', (t) => {
  const root = tmpRoot(t);
  const storeDir = storeDirOf(root);
  const index = emptyEvidenceIndex();
  const a = archiveMobileEvidence({ run: run('run-a'), folder: path.join(root, 'runs', 'run-a'), artifacts: [{ kind: 'screenshot', name: 'same', data: PNG }], storeDir, index });
  const b = archiveMobileEvidence({ run: run('run-b'), folder: path.join(root, 'runs', 'run-b'), artifacts: [{ kind: 'screenshot', name: 'same', data: PNG }], storeDir, index });
  const digest = sha256Of(PNG);
  const blob = blobPath(storeDir, digest);
  assert.ok(fs.existsSync(blob), 'the blob exists');
  assert.equal(a.store.failed.length, 0);
  assert.equal(b.store.failed.length, 0);
  // Both run files are hard links to the one blob: the bytes are on disk once.
  for (const folder of ['run-a', 'run-b']) {
    const file = path.join(root, 'runs', folder, 'mobile', 'screenshot', 'same.png');
    assert.ok(fs.statSync(file).nlink >= 2, `${folder}: hard-linked`);
    assert.equal(sha256OfFile(file), digest);
  }
  // The index records both copies of the digest: one authoritative, one duplicate.
  const copies = copiesOf(index, digest);
  assert.equal(copies.copies, 2);
  assert.equal(copies.duplicates.length, 1);
});

test('UT-ATS604-006: a caller-supplied digest is NEVER trusted -- the host recomputes it', (t) => {
  const root = tmpRoot(t);
  const folder = path.join(root, 'runs', 'run-forged');
  const forged = 'f'.repeat(64);
  const result = archiveMobileEvidence({ run: run('run-forged'), folder, artifacts: [{ kind: 'screenshot', name: 'x', data: PNG, sha256: forged }] });
  const real = sha256Of(PNG);
  assert.notEqual(real, forged);
  assert.equal(result.archived[0].sha256, real);
  assert.equal(result.manifest.artifacts.find((e) => e.file === 'mobile/screenshot/x.png').sha256, real);
});

test('UT-ATS604-007: an already-written device file (source) is archived by copy with a host digest', (t) => {
  const root = tmpRoot(t);
  const staging = path.join(root, 'device-evidence');
  fs.mkdirSync(staging, { recursive: true });
  const source = path.join(staging, 'hierarchy.xml');
  fs.writeFileSync(source, HIERARCHY, 'utf8');
  const folder = path.join(root, 'runs', 'run-src');
  const result = archiveMobileEvidence({ run: run('run-src'), folder, artifacts: [{ kind: 'hierarchy', name: 'dump.xml', source, testUid: 'TC-009', attempt: 1 }] });
  assert.equal(result.archived[0].sha256, sha256Of(Buffer.from(HIERARCHY, 'utf8')));
  assert.equal(fs.readFileSync(path.join(folder, 'mobile/hierarchy/dump.xml'), 'utf8'), HIERARCHY);
  assert.equal(verifyEvidence(folder).verified, true);
});

test('UT-ATS604-008: the manifest is a FUNCTION of the run and the content -- two archives agree', (t) => {
  const root = tmpRoot(t);
  const r = run('run-det');
  const a = archiveMobileEvidence({ run: r, folder: path.join(root, 'a'), artifacts: fourArtifacts() });
  const b = archiveMobileEvidence({ run: r, folder: path.join(root, 'b'), artifacts: fourArtifacts() });
  assert.deepEqual(a.manifest, b.manifest);
  assert.deepEqual(
    a.manifest,
    buildManifest(r, path.join(root, 'a')),
    'the manifest can be rebuilt from the folder and matches',
  );
});

test('UT-ATS604-009: an invalid run or an empty artifact list is refused', (t) => {
  const root = tmpRoot(t);
  assert.throws(() => archiveMobileEvidence({ run: {}, folder: path.join(root, 'x'), artifacts: fourArtifacts() }), (e) => e.code === 'MOBILE_ARCHIVE_RUN_INVALID');
  assert.throws(() => archiveMobileEvidence({ run: run('r'), folder: path.join(root, 'x'), artifacts: [] }), (e) => e.code === 'MOBILE_ARCHIVE_DATA_MISSING');
  assert.throws(() => archiveMobileEvidence({ run: run('r'), folder: path.join(root, 'x'), artifacts: [{ kind: 'log', name: 'empty', data: '' }] }), (e) => e.code === 'MOBILE_ARCHIVE_DATA_MISSING');
  assert.throws(() => archiveMobileEvidence({ run: run('r'), folder: path.join(root, 'x'), artifacts: [{ kind: 'log', name: 'nofile', source: path.join(root, 'absent.log') }] }), (e) => e.code === 'MOBILE_ARCHIVE_DATA_MISSING');
});

test('UT-ATS604-010: without a store the archive is still complete and verifiable', (t) => {
  const root = tmpRoot(t);
  const folder = path.join(root, 'runs', 'run-nostore');
  const result = archiveMobileEvidence({ run: run('run-nostore'), folder, artifacts: fourArtifacts() });
  assert.equal(result.store, null);
  assert.equal(result.indexed, null);
  assert.equal(verifyEvidence(folder).verified, true);
});

test('UT-ATS604-011: an artifact above the evidence limit is REFUSED, not silently uncovered', (t) => {
  const root = tmpRoot(t);
  const big = Buffer.alloc(MAX_EVIDENCE_BYTES + 1, 0x61);
  assert.throws(
    () => archiveMobileEvidence({ run: run('run-big'), folder: path.join(root, 'big'), artifacts: [{ kind: 'video', name: 'huge', data: big }] }),
    (e) => e.code === 'MOBILE_ARCHIVE_DATA_MISSING' && /larger than the evidence limit/.test(e.message),
  );
});

test('UT-ATS604-012: engine and surface classification -- mobile runners fold to mobile, Tauri is a surface', () => {
  assert.equal(engineOf({ runner: 'android' }), 'mobile');
  assert.equal(engineOf({ runner: 'mobile' }), 'mobile');
  assert.equal(engineOf({ runner: 'maestro' }), 'mobile');
  assert.equal(engineOf({ runner: 'playwright' }), 'playwright');
  assert.equal(engineOf({ runner: 'wdio' }), 'wdio');
  assert.equal(engineOf({}), 'playwright');
  assert.equal(surfaceOf({ surface: 'tauri' }), 'tauri');
  assert.equal(surfaceOf({}), 'web');
});