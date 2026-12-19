/**
 * ATS-604 -- the unified cross-engine evidence chain: the INTEGRATION
 * tests.
 *
 * A real temporary data directory with three runs -- Web (playwright),
 * Tauri (playwright inside the desktop shell) and mobile (android) -- goes
 * through the WHOLE chain: archive -> manifest verification -> unified
 * query -> one evidence inventory -> tamper detection -> retention.
 *
 * The Web/Tauri fixtures are synthetic report/trace bytes (the real
 * browser chain was measured by ATS-107/209); the mobile fixtures are
 * synthetic device bytes (the real device chain was measured by ATS-603
 * on another machine). Nothing here claims a device or browser pass.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  archiveMobileEvidence,
  assertUnifiedCoverage,
  unifiedEvidenceManifest,
  unifiedEvidenceQuery,
} from '../server/evidence/mobile-archive.mjs';
import {
  MANIFEST_FILENAME,
  buildManifest,
  cleanRunEvidence,
  sha256Of,
  verifyEvidence,
} from '../server/evidence/manifest.mjs';
import { blobPath, storeBlob, storeDirOf } from '../server/evidence/store.mjs';
import { emptyEvidenceIndex } from '../server/evidence/dedup.mjs';

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('0000000049454e44ae426082', 'hex'),
]);
const HIERARCHY = '<?xml version="1.0"?><hierarchy><node text="登录" bounds="[0,0][1080,2400]"/></hierarchy>';
const REPORT = JSON.stringify({ stats: { expected: 1, unexpected: 0 }, suites: [] });
const TRACE = Buffer.from('504b0304140000000800', 'hex'); // a zip local-header stand-in

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats604-it-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A Web/Tauri run folder: report + trace + the run's record files. */
function webRunFolder(root, id, { surface = 'web' } = {}) {
  const folder = path.join(root, 'runs', id);
  fs.mkdirSync(path.join(folder, 'results'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'report.json'), REPORT, 'utf8');
  fs.writeFileSync(path.join(folder, 'results', 'trace.zip'), TRACE);
  fs.writeFileSync(path.join(folder, 'events.jsonl'), '{"seq":1,"type":"run.started"}\n', 'utf8');
  fs.writeFileSync(path.join(folder, 'stdout.log'), 'ok\n', 'utf8');
  const run = {
    id, projectUid: 'proj-1', status: 'passed', runner: 'playwright', surface,
    startedAt: '2026-12-19T09:00:00.000Z', finishedAt: '2026-12-19T09:00:10.000Z',
    attempts: [{ testUid: `TC-${id}`, retry: 0, status: 'passed', duration: 10000 }],
    summary: { passed: 1, failed: 0, skipped: 0, total: 1 },
  };
  fs.writeFileSync(path.join(folder, MANIFEST_FILENAME), JSON.stringify(buildManifest(run, folder), null, 2), 'utf8');
  return run;
}

/** The three-engine world: two browser runs and one archived mobile run. */
function threeEngineWorld(t, { store = true } = {}) {
  const root = tmpRoot(t);
  const storeDir = store ? storeDirOf(root) : null;
  const index = emptyEvidenceIndex();
  const web = webRunFolder(root, 'run-web');
  const tauri = webRunFolder(root, 'run-tauri', { surface: 'tauri' });
  const mobileRun = {
    id: 'run-mobile', projectUid: 'proj-1', status: 'failed', runner: 'android',
    startedAt: '2026-12-19T10:00:00.000Z', finishedAt: '2026-12-19T10:00:05.000Z',
    attempts: [{ testUid: 'TC-M01', retry: 0, status: 'failed', duration: 5000, error: 'element-not-found: 登录' }],
    summary: { passed: 0, failed: 1, skipped: 0, total: 1 },
  };
  archiveMobileEvidence({
    run: mobileRun,
    folder: path.join(root, 'runs', 'run-mobile'),
    artifacts: [
      { kind: 'screenshot', name: 'step-1', data: PNG, testUid: 'TC-M01', attempt: 0, stepIndex: 1 },
      { kind: 'video', name: 'flow', data: Buffer.from('000000206674797069736f6d', 'hex'), testUid: 'TC-M01', attempt: 0 },
      { kind: 'log', name: 'logcat', data: REPORT, testUid: 'TC-M01', attempt: 0 }, // SAME bytes as the web report: cross-engine dedup
      { kind: 'hierarchy', name: 'step-2-failure', data: HIERARCHY, testUid: 'TC-M01', attempt: 0, stepIndex: 2 },
    ],
    storeDir,
    index,
  });
  const runs = [web, tauri, mobileRun];
  const folderOf = (r) => path.join(root, 'runs', r.id);
  return { root, storeDir, index, runs, folderOf };
}

test('IT-ATS604-001: the unified query reports Web, Tauri AND mobile together -- attempts in one shape', (t) => {
  const { runs, folderOf } = threeEngineWorld(t);
  const result = unifiedEvidenceQuery({ runs, folderOf });
  assert.equal(result.totals.runs, 3);
  assert.equal(result.totals.mobileRuns, 1);
  const byId = Object.fromEntries(result.runs.map((r) => [r.runId, r]));
  assert.equal(byId['run-web'].engine, 'playwright');
  assert.equal(byId['run-web'].surface, 'web');
  assert.equal(byId['run-tauri'].engine, 'playwright');
  assert.equal(byId['run-tauri'].surface, 'tauri');
  assert.equal(byId['run-mobile'].engine, 'mobile');
  // The mobile evidence is all there: four kinds plus the sidecar.
  const mobileFiles = byId['run-mobile'].evidence.files.map((f) => f.file);
  for (const kind of ['screenshot', 'video', 'log', 'hierarchy']) {
    assert.ok(mobileFiles.some((f) => f.startsWith(`mobile/${kind}/`)), kind);
  }
  // Attempts are queryable across engines in the SAME shape (ATS-208).
  for (const r of result.runs) {
    assert.ok(Array.isArray(r.attempts) && r.attempts.length === 1);
    assert.ok(typeof r.attempts[0].testUid === 'string');
    assert.ok(['passed', 'failed'].includes(r.attempts[0].status));
  }
  assert.equal(assertUnifiedCoverage(result, runs, folderOf).ok, true);
});

test('IT-ATS604-002: ONE inventory lists every engine\'s evidence with SHA-256 and a stable set digest', (t) => {
  const { runs, folderOf } = threeEngineWorld(t);
  const a = unifiedEvidenceManifest({ runs, folderOf });
  const b = unifiedEvidenceManifest({ runs, folderOf });
  assert.equal(a.setDigest, b.setDigest, 'the inventory is a function of the evidence');
  assert.match(a.setDigest, /^[0-9a-f]{64}$/);
  const engines = new Set(a.entries.map((e) => e.engine));
  assert.ok(engines.has('playwright') && engines.has('mobile'));
  assert.ok(a.entries.some((e) => e.surface === 'tauri'));
  assert.ok(a.entries.some((e) => e.runId === 'run-mobile' && e.file.startsWith('mobile/hierarchy/')));
  for (const e of a.entries) {
    assert.match(e.sha256, /^[0-9a-f]{64}$/);
    assert.equal(e.sha256, digestOf(path.join(folderOf({ id: e.runId }), e.file)));
  }
  assert.equal(a.count, a.entries.length);
  assert.equal(a.runs.length, 3);
});

/** The digest of a file, recomputed for the inventory cross-check. */
function digestOf(file) {
  return sha256Of(fs.readFileSync(file));
}

test('IT-ATS604-003: every archive verifies; tampering the mobile screenshot fails ONLY that run, by name', (t) => {
  const { runs, folderOf } = threeEngineWorld(t);
  for (const r of runs) assert.equal(verifyEvidence(folderOf(r)).verified, true, r.id);
  const shot = path.join(folderOf({ id: 'run-mobile' }), 'mobile', 'screenshot', 'step-1.png');
  fs.appendFileSync(shot, Buffer.from([0x00]));
  const result = unifiedEvidenceQuery({ runs, folderOf });
  const byId = Object.fromEntries(result.runs.map((r) => [r.runId, r]));
  assert.equal(byId['run-mobile'].verified, false);
  assert.ok(byId['run-mobile'].issues.changed.some((c) => c.file === 'mobile/screenshot/step-1.png'));
  assert.equal(byId['run-web'].verified, true);
  assert.equal(byId['run-tauri'].verified, true);
});

test('IT-ATS604-004: retention cleans the mobile evidence but the run stays queryable -- metadata is never dropped', (t) => {
  const { runs, folderOf } = threeEngineWorld(t);
  const folder = folderOf({ id: 'run-mobile' });
  const cleaned = cleanRunEvidence(folder);
  assert.ok(cleaned.removed.length > 0);
  assert.ok(cleaned.kept.includes(MANIFEST_FILENAME));
  const result = unifiedEvidenceQuery({ runs, folderOf });
  // The mobile run is STILL in the query: its record outlives its files.
  const mobile = result.runs.find((r) => r.runId === 'run-mobile');
  assert.ok(mobile, 'the cleaned mobile run is not dropped from the unified query');
  assert.equal(mobile.attempts.length, 1);
  assert.equal(mobile.evidence.count, 0);
  // The cleaning is explained, not a tamper: the verdict stays verified.
  assert.equal(mobile.verified, true, JSON.stringify(mobile.issues, null, 2));
  assert.equal(assertUnifiedCoverage(result, runs, folderOf).ok, true);
});

test('IT-ATS604-005: cross-engine dedup -- the web report and the mobile log share ONE blob', (t) => {
  const { root, storeDir, folderOf } = threeEngineWorld(t);
  const digest = sha256Of(Buffer.from(REPORT, 'utf8'));
  const blob = blobPath(storeDir, digest);
  assert.ok(fs.existsSync(blob), 'the shared blob exists');
  // Storing the web report finds the blob ALREADY stored by the mobile log.
  const webReport = path.join(folderOf({ id: 'run-web' }), 'report.json');
  const again = storeBlob(storeDir, webReport, digest);
  assert.equal(again.stored, true);
  assert.equal(again.alreadyStored, true);
  // The mobile log file is a hard link to the blob.
  const mobileLog = path.join(folderOf({ id: 'run-mobile' }), 'mobile', 'log', 'logcat.log');
  assert.ok(fs.statSync(mobileLog).nlink >= 2);
  assert.equal(fs.readFileSync(mobileLog, 'utf8'), REPORT);
});

test('IT-ATS604-006: a run without a folder is reported as unverified, never silently dropped', (t) => {
  const { runs, folderOf } = threeEngineWorld(t);
  const ghost = { id: 'run-ghost', runner: 'android', status: 'error', attempts: [] };
  const result = unifiedEvidenceQuery({ runs: [...runs, ghost], folderOf: (r) => (r.id === 'run-ghost' ? null : folderOf(r)) });
  assert.equal(result.totals.runs, 4);
  const g = result.runs.find((r) => r.runId === 'run-ghost');
  assert.ok(g);
  assert.equal(g.verified, false);
  assert.equal(g.evidence.count, 0);
});