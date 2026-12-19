/**
 * ATS-604 -- the NEGATIVE CONTROLS: a missing/mismatched SHA-256, a
 * tampered blob, a unified query that drops the mobile record -- each
 * must turn RED. The unmutated archive stays green.
 *
 * A pass here means the defect was CAUGHT.
 *
 * Design: docs/52-ATS604-MOBILE-EVIDENCE.md §5.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  MobileArchiveError,
  archiveMobileEvidence,
  assembleUnifiedInventory,
  assertUnifiedCoverage,
  unifiedEvidenceQuery,
} from '../server/evidence/mobile-archive.mjs';
import {
  MANIFEST_FILENAME,
  sha256Of,
  sha256OfFile,
  verifyEvidence,
} from '../server/evidence/manifest.mjs';
import { blobPath, storeBlob, storeDirOf } from '../server/evidence/store.mjs';

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('0000000049454e44ae426082', 'hex'),
]);

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats604-neg-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const mobileRun = (id) => ({
  id, projectUid: 'proj-1', status: 'failed', runner: 'android',
  startedAt: '2026-12-19T10:00:00.000Z', finishedAt: '2026-12-19T10:00:05.000Z',
  attempts: [{ testUid: 'TC-M01', retry: 0, status: 'failed', duration: 5000 }],
});

function archivedWorld(t) {
  const root = tmpRoot(t);
  const storeDir = storeDirOf(root);
  const run = mobileRun('run-mobile');
  const folder = path.join(root, 'runs', run.id);
  archiveMobileEvidence({
    run, folder, storeDir,
    artifacts: [
      { kind: 'screenshot', name: 'step-1', data: PNG, testUid: 'TC-M01', attempt: 0 },
      { kind: 'hierarchy', name: 'tree', data: '<hierarchy><node text="登录"/></hierarchy>', testUid: 'TC-M01', attempt: 0 },
    ],
  });
  return { root, storeDir, run, folder, folderOf: (r) => path.join(root, 'runs', r.id) };
}

test('NEG-ATS604-001: an evidence entry WITHOUT a SHA-256 turns the coverage validator RED', (t) => {
  const { run, folderOf } = archivedWorld(t);
  const result = unifiedEvidenceQuery({ runs: [run], folderOf });
  result.runs[0].evidence.files[0].sha256 = '';
  const verdict = assertUnifiedCoverage(result, [run], folderOf);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.violations.some((v) => v.code === 'DIGEST_INVALID'));
});

test('NEG-ATS604-002: a MISMATCHED SHA-256 in the manifest turns the verification RED, naming the file', (t) => {
  const { folder } = archivedWorld(t);
  const manifestFile = path.join(folder, MANIFEST_FILENAME);
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  const entry = manifest.artifacts.find((e) => e.file === 'mobile/screenshot/step-1.png');
  entry.sha256 = 'a'.repeat(64); // well-formed but WRONG
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2), 'utf8');
  const verdict = verifyEvidence(folder);
  assert.equal(verdict.verified, false);
  assert.ok(verdict.changed.some((c) => c.file === 'mobile/screenshot/step-1.png' && c.expected === 'a'.repeat(64) && c.actual === sha256Of(PNG)));
});

test('NEG-ATS604-003: a TAMPERED blob is detectable -- and the store refuses to reuse the poisoned bytes', (t) => {
  const { root, storeDir, folder } = archivedWorld(t);
  const digest = sha256Of(PNG);
  const blob = blobPath(storeDir, digest);
  const shot = path.join(folder, 'mobile', 'screenshot', 'step-1.png');
  // The tamper goes through the run file: the hard link makes it visible
  // in the blob too (the amplified blast radius ATS-209 documents).
  fs.appendFileSync(shot, Buffer.from([0xff]));
  assert.notEqual(sha256OfFile(blob), digest, 'the tamper reached the blob through the hard link');
  const verdict = verifyEvidence(folder);
  assert.equal(verdict.verified, false);
  assert.ok(verdict.changed.some((c) => c.file === 'mobile/screenshot/step-1.png'));
  // A fresh run producing the SAME content must not inherit the poisoned
  // blob: storeBlob verifies before reuse and replaces the wrong bytes.
  const fresh = path.join(root, 'fresh.png');
  fs.writeFileSync(fresh, PNG);
  const stored = storeBlob(storeDir, fresh, digest);
  assert.equal(stored.stored, true);
  assert.equal(stored.alreadyStored, false, 'the poisoned blob was replaced, not reused');
  assert.equal(sha256OfFile(blob), digest);
});

test('NEG-ATS604-004: a unified query that DROPS the mobile record turns RED', (t) => {
  const { run, folderOf } = archivedWorld(t);
  const webRun = { id: 'run-web', runner: 'playwright', status: 'passed', attempts: [] };
  const result = unifiedEvidenceQuery({ runs: [webRun, run], folderOf });
  // The mutation: the mobile record is dropped from the result.
  result.runs = result.runs.filter((r) => r.engine !== 'mobile');
  const verdict = assertUnifiedCoverage(result, [webRun, run], folderOf);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.violations.some((v) => v.runId === 'run-mobile' && v.code === 'MOBILE_RUN_MISSING'));
});

test('NEG-ATS604-005: dropping a mobile evidence FILE from the query turns RED', (t) => {
  const { run, folderOf } = archivedWorld(t);
  const result = unifiedEvidenceQuery({ runs: [run], folderOf });
  const dropped = result.runs[0].evidence.files.find((f) => f.file.startsWith('mobile/hierarchy/'));
  result.runs[0].evidence.files = result.runs[0].evidence.files.filter((f) => f !== dropped);
  const verdict = assertUnifiedCoverage(result, [run], folderOf);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.violations.some((v) => v.code === 'EVIDENCE_FILE_MISSING' && /mobile\/hierarchy\//.test(v.message)));
});

test('NEG-ATS604-006: the ONE inventory refuses an entry without a valid SHA-256 -- it throws, not pretends', (t) => {
  const { run, folderOf } = archivedWorld(t);
  const result = unifiedEvidenceQuery({ runs: [run], folderOf });
  result.runs[0].evidence.files[0].sha256 = 'not-a-digest';
  assert.throws(
    () => assembleUnifiedInventory(result),
    (e) => e instanceof MobileArchiveError && e.code === 'MOBILE_EVIDENCE_DIGEST_INVALID',
  );
});

test('NEG-ATS604-007: an unknown evidence kind is refused', (t) => {
  const root = tmpRoot(t);
  assert.throws(
    () => archiveMobileEvidence({ run: mobileRun('r'), folder: path.join(root, 'r'), artifacts: [{ kind: 'network-har', name: 'x', data: PNG }] }),
    (e) => e.code === 'MOBILE_ARCHIVE_KIND_INVALID',
  );
});

test('NEG-ATS604-008: a traversal name never escapes the run folder', (t) => {
  const root = tmpRoot(t);
  const folder = path.join(root, 'runs', 'r');
  assert.throws(
    () => archiveMobileEvidence({ run: mobileRun('r'), folder, artifacts: [{ kind: 'screenshot', name: '../../evil.png', data: PNG }] }),
    (e) => e.code === 'MOBILE_ARCHIVE_NAME_INVALID',
  );
  assert.equal(fs.existsSync(path.join(root, 'evil.png')), false);
});

test('NEG-ATS604-009: a forged caller digest never reaches the manifest', (t) => {
  const root = tmpRoot(t);
  const folder = path.join(root, 'runs', 'r');
  const forged = '0'.repeat(64);
  const result = archiveMobileEvidence({ run: mobileRun('r'), folder, artifacts: [{ kind: 'screenshot', name: 'x', data: PNG, sha256: forged }] });
  const entry = result.manifest.artifacts.find((e) => e.file === 'mobile/screenshot/x.png');
  assert.notEqual(entry.sha256, forged);
  assert.equal(entry.sha256, sha256OfFile(path.join(folder, entry.file)));
});

test('NEG-ATS604-010: the UNMUTATED archive stays GREEN (the control of the controls)', (t) => {
  const { run, folder, folderOf } = archivedWorld(t);
  assert.equal(verifyEvidence(folder).verified, true);
  const result = unifiedEvidenceQuery({ runs: [run], folderOf });
  assert.equal(result.runs[0].verified, true);
  const verdict = assertUnifiedCoverage(result, [run], folderOf);
  assert.equal(verdict.ok, true, JSON.stringify(verdict.violations, null, 2));
});