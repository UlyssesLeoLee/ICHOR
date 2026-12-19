/**
 * ATS-604 -- the MOBILE EVIDENCE ARCHIVE and the UNIFIED cross-engine
 * evidence query.
 *
 * WHAT THIS MODULE IS
 * -------------------
 * The ADAPTATION LAYER between the mobile runner's output (ATS-603 writes
 * screenshots, logs, videos and view hierarchies into the evidence root)
 * and the unified Evidence model (ATS-209/218). It does NOT reimplement
 * the manifest, the store or the deduplication: it USES their read-only
 * interfaces --
 *
 *   * `buildManifest` / `collectEvidence` / `verifyEvidence` (manifest.mjs)
 *   * `storeBlob` / `linkToBlob`                            (store.mjs)
 *   * `indexRunEvidence`                                  (dedup.mjs)
 *
 * -- and adds the two things that were missing:
 *
 *   1. ARCHIVING: device-produced bytes become files inside the run
 *      folder, with a HOST-computed SHA-256 (FR-015: an untrusted device
 *      does not name its own digest), a metadata sidecar that binds every
 *      file to its Test/Attempt, and the same manifest every engine gets.
 *      The view hierarchy is FIRST-CLASS evidence: it goes through exactly
 *      the same path as a screenshot, never an optional attachment.
 *
 *   2. THE UNIFIED QUERY: Web (playwright), Tauri (playwright inside the
 *      desktop shell) and mobile runs are queried TOGETHER -- same
 *      Run/Test/Attempt shape (ATS-208), same evidence entries with
 *      SHA-256 -- and folded into ONE evidence inventory. A coverage
 *      validator makes a query that dropped a mobile record turn RED.
 *
 * THE BOUNDARY (stated, not implied)
 * ----------------------------------
 *   * The existing evidence files are NOT modified; this module is a
 *     library. Wiring it into Bridge routes is a later task.
 *   * The manifest is NOT signed (ATS-209's own boundary): what is
 *     detected is a file that no longer matches the manifest it was
 *     archived with -- not a WORM guarantee.
 *   * The fixtures are synthetic bytes; no real device is involved. The
 *     real-device chain was measured by ATS-603 on another machine.
 *
 * Design: docs/52-ATS604-MOBILE-EVIDENCE.md.
 */
import fs from 'node:fs';
import path from 'node:path';

import {
  MANIFEST_FILENAME,
  MAX_EVIDENCE_BYTES,
  buildManifest,
  collectEvidence,
  evidenceSetDigest,
  sha256Of,
  verifyEvidence,
} from './manifest.mjs';
import { linkToBlob, storeBlob } from './store.mjs';
import { indexRunEvidence } from './dedup.mjs';

/** The mobile evidence kinds, a CLOSED set (docs/25 §6). */
export const MOBILE_EVIDENCE_KINDS = Object.freeze(['screenshot', 'video', 'log', 'hierarchy']);

/** The default extension of each kind, when the name carries none. */
export const MOBILE_EVIDENCE_EXTENSION = Object.freeze({
  screenshot: '.png',
  video: '.mp4',
  log: '.log',
  hierarchy: '.xml',
});

/** The sidecar that binds every archived file to its Test/Attempt. */
export const MOBILE_ARCHIVE_SIDECAR = 'mobile/archive.json';

/** The error codes this module raises, a closed set. */
export const MOBILE_ARCHIVE_ERROR_CODES = Object.freeze([
  'MOBILE_ARCHIVE_RUN_INVALID',
  'MOBILE_ARCHIVE_KIND_INVALID',
  'MOBILE_ARCHIVE_NAME_INVALID',
  'MOBILE_ARCHIVE_DATA_MISSING',
  'MOBILE_EVIDENCE_DIGEST_INVALID',
]);

/** The error this module throws. */
export class MobileArchiveError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'MobileArchiveError';
    this.code = code;
    this.details = details;
  }
}

const SHA256_HEX = /^[0-9a-f]{64}$/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

/** The runners that are the MOBILE engine. Everything else keeps its name. */
const MOBILE_RUNNERS = Object.freeze(new Set(['android', 'mobile', 'maestro']));

/**
 * The engine of a run record: `mobile` for the mobile runners, the runner's
 * own name otherwise (default playwright -- the manifest's own default).
 */
export function engineOf(run) {
  const runner = typeof run?.runner === 'string' && run.runner ? run.runner : 'playwright';
  return MOBILE_RUNNERS.has(runner) ? 'mobile' : runner;
}

/**
 * The surface of a run: `tauri` when the run record says so, `web`
 * otherwise. A Tauri run uses the SAME engine as a Web run -- the shell is
 * a surface, not a second engine.
 */
export function surfaceOf(run) {
  return run?.surface === 'tauri' ? 'tauri' : 'web';
}

/**
 * Sanitise an evidence file name: one path segment, no traversal, no
 * control character. The name is UNTRUSTED input (it may come from a
 * device), so it never decides where the file lands beyond its kind
 * directory.
 */
export function sanitiseMobileEvidenceName(name, kind) {
  if (typeof name !== 'string' || !name.trim() || name.length > 200) {
    throw new MobileArchiveError('MOBILE_ARCHIVE_NAME_INVALID', 'the evidence name must be a non-empty string of at most 200 characters', { name });
  }
  if (CONTROL_CHARACTERS.test(name) || name.includes('/') || name.includes('\\') || name.includes('..') || path.isAbsolute(name) || /^[a-zA-Z]:/.test(name)) {
    throw new MobileArchiveError('MOBILE_ARCHIVE_NAME_INVALID', 'the evidence name must be one plain path segment', { name });
  }
  const trimmed = name.trim();
  return path.extname(trimmed) ? trimmed : `${trimmed}${MOBILE_EVIDENCE_EXTENSION[kind]}`;
}

/**
 * Archive mobile evidence into the run folder and build the unified
 * manifest.
 *
 * Every byte is written INSIDE the run folder under `mobile/<kind>/`, the
 * SHA-256 is computed by the HOST (a caller-supplied digest is ignored --
 * never trusted), the sidecar binds each file to its Test/Attempt, and the
 * manifest is the SAME `buildManifest` every engine uses.
 *
 * Deduplication is optional and delegated: with a `storeDir` the artifacts
 * are stored content-addressed and hard-linked (the store verifies an
 * existing blob before reuse); with an `index` the copies are recorded in
 * the deduplication index.
 *
 * @param {object} options
 * @param {object} options.run       the run record (needs `id`)
 * @param {string} options.folder    the run folder
 * @param {Array}  options.artifacts [{kind, name, data|source, testUid?, attempt?, stepIndex?}]
 * @param {string} [options.storeDir] the content-addressed store directory
 * @param {object} [options.index]    the deduplication index (state.evidenceIndex)
 * @returns {{ok:boolean, manifest:object, archived:object[], store:object|null, indexed:object|null}}
 */
export function archiveMobileEvidence({ run, folder, artifacts, storeDir = null, index = null } = {}) {
  if (!run || typeof run.id !== 'string' || !run.id) {
    throw new MobileArchiveError('MOBILE_ARCHIVE_RUN_INVALID', 'the run record must carry an id');
  }
  if (typeof folder !== 'string' || !folder) {
    throw new MobileArchiveError('MOBILE_ARCHIVE_RUN_INVALID', 'the run folder must be a non-empty path');
  }
  if (!Array.isArray(artifacts) || artifacts.length === 0) {
    throw new MobileArchiveError('MOBILE_ARCHIVE_DATA_MISSING', 'there is no evidence to archive');
  }

  const archived = [];
  for (const artifact of artifacts) {
    if (!artifact || !MOBILE_EVIDENCE_KINDS.includes(artifact.kind)) {
      throw new MobileArchiveError('MOBILE_ARCHIVE_KIND_INVALID', `the evidence kind ${artifact?.kind} is not in {${MOBILE_EVIDENCE_KINDS.join(', ')}}`, { kind: artifact?.kind });
    }
    const name = sanitiseMobileEvidenceName(artifact.name, artifact.kind);
    const relative = `mobile/${artifact.kind}/${name}`;
    // The bytes: inline data, or an already-written device file. A
    // caller-supplied sha256 is deliberately NOT read here.
    let bytes;
    if (artifact.data !== undefined && artifact.data !== null) {
      bytes = Buffer.isBuffer(artifact.data) ? artifact.data : Buffer.from(String(artifact.data), 'utf8');
    } else if (typeof artifact.source === 'string' && artifact.source) {
      try { bytes = fs.readFileSync(artifact.source); }
      catch (e) {
        throw new MobileArchiveError('MOBILE_ARCHIVE_DATA_MISSING', `the source file could not be read (${e.code ?? e.message})`, { source: artifact.source });
      }
    } else {
      throw new MobileArchiveError('MOBILE_ARCHIVE_DATA_MISSING', 'the artifact carries neither data nor a source file', { name });
    }
    if (bytes.length === 0) {
      throw new MobileArchiveError('MOBILE_ARCHIVE_DATA_MISSING', 'the artifact is empty', { name });
    }
    if (bytes.length > MAX_EVIDENCE_BYTES) {
      // A file above the evidence limit would be OUTSIDE the manifest's
      // tamper detection (ATS-209's collector skips it). Refusing it here
      // is the honest answer: an archive that cannot be covered is not
      // an archive.
      throw new MobileArchiveError('MOBILE_ARCHIVE_DATA_MISSING', `the artifact is larger than the evidence limit (${MAX_EVIDENCE_BYTES} bytes)`, { name, size: bytes.length });
    }
    const absolute = path.join(folder, relative);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, bytes);
    archived.push({
      kind: artifact.kind,
      file: relative,
      size: bytes.length,
      // The HOST computes the digest. The device does not name its own.
      sha256: sha256Of(bytes),
      testUid: artifact.testUid ?? null,
      attempt: Number.isInteger(artifact.attempt) ? artifact.attempt : null,
      stepIndex: Number.isInteger(artifact.stepIndex) ? artifact.stepIndex : null,
    });
  }

  // The sidecar binds every file to its Test/Attempt. It is itself an
  // evidence file: it goes into the manifest and under the same tamper
  // detection as the bytes it describes.
  const sidecarAbsolute = path.join(folder, MOBILE_ARCHIVE_SIDECAR);
  fs.mkdirSync(path.dirname(sidecarAbsolute), { recursive: true });
  fs.writeFileSync(sidecarAbsolute, JSON.stringify({
    runId: run.id,
    engine: engineOf(run),
    files: archived.map(({ kind, file, size, sha256, testUid, attempt, stepIndex }) => ({ kind, file, size, sha256, testUid, attempt, stepIndex })),
  }, null, 2), 'utf8');

  // The manifest is the SAME one every engine gets. Written atomically:
  // a reader never sees a half-written manifest.
  const manifest = buildManifest(run, folder);
  const manifestAbsolute = path.join(folder, MANIFEST_FILENAME);
  const tmp = `${manifestAbsolute}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2), 'utf8');
  fs.renameSync(tmp, manifestAbsolute);

  // Deduplication, delegated to the read-only store/index interfaces.
  let store = null;
  if (storeDir) {
    store = { stored: 0, linked: 0, failed: [] };
    for (const entry of manifest.artifacts) {
      const file = path.join(folder, entry.file);
      const result = storeBlob(storeDir, file, entry.sha256);
      if (!result.stored) {
        store.failed.push({ file: entry.file, reason: result.reason });
        continue;
      }
      store.stored += 1;
      const link = linkToBlob(file, result.path);
      if (link.linked) store.linked += 1;
      else store.failed.push({ file: entry.file, reason: link.reason });
    }
  }
  const indexed = index ? indexRunEvidence(index, run, manifest.artifacts) : null;

  return { ok: true, manifest, archived, store, indexed };
}

/* ------------------------------------------------------------------ */
/* The unified cross-engine query                                       */
/* ------------------------------------------------------------------ */

/**
 * Query Web, Tauri and mobile runs TOGETHER.
 *
 * Every run record is reported -- the query never filters an engine out.
 * The attempts are the run record's own unified model (ATS-208); the
 * evidence entries carry the SHA-256 the manifest archived; the integrity
 * verdict is the read-only `verifyEvidence`.
 *
 * @param {object} options
 * @param {object[]} options.runs     the run records (any engine)
 * @param {(run:object)=>string} options.folderOf  the run folder of a record
 */
export function unifiedEvidenceQuery({ runs, folderOf } = {}) {
  if (!Array.isArray(runs) || typeof folderOf !== 'function') {
    throw new MobileArchiveError('MOBILE_ARCHIVE_RUN_INVALID', 'runs and folderOf are required');
  }
  const out = [];
  for (const run of runs) {
    if (!run || typeof run.id !== 'string') continue;
    const folder = folderOf(run);
    const files = folder ? collectEvidence(folder) : [];
    const verdict = folder ? verifyEvidence(folder) : { verified: false, missing: [], changed: [], rejected: [], reason: 'the run has no folder' };
    out.push({
      runId: run.id,
      engine: engineOf(run),
      surface: surfaceOf(run),
      status: run.status ?? null,
      attempts: Array.isArray(run.attempts) ? run.attempts : [],
      summary: run.summary ?? null,
      evidence: {
        count: files.length,
        totalBytes: files.reduce((n, f) => n + (Number(f.size) || 0), 0),
        files,
      },
      verified: Boolean(verdict.verified),
      issues: {
        missing: verdict.missing ?? [],
        changed: verdict.changed ?? [],
        rejected: verdict.rejected ?? [],
        reason: verdict.reason ?? '',
      },
    });
  }
  return {
    runs: out,
    totals: {
      runs: out.length,
      mobileRuns: out.filter((r) => r.engine === 'mobile').length,
      evidenceFiles: out.reduce((n, r) => n + r.evidence.count, 0),
      totalBytes: out.reduce((n, r) => n + r.evidence.totalBytes, 0),
    },
  };
}

/**
 * The COVERAGE validator of a unified query result -- the negative-control
 * landing point.
 *
 * A query that dropped a run (especially a MOBILE run), dropped an
 * evidence file that is on disk, or carries an entry without a valid
 * SHA-256 is not a unified query. Every violation is named.
 *
 * @returns {{ok:boolean, violations:{runId:string, code:string, message:string}[]}}
 */
export function assertUnifiedCoverage(result, runs, folderOf = null) {
  const violations = [];
  const push = (runId, code, message) => violations.push({ runId, code, message });
  const reported = new Map((result?.runs ?? []).map((r) => [r.runId, r]));
  for (const run of runs ?? []) {
    if (!run || typeof run.id !== 'string') continue;
    const entry = reported.get(run.id);
    if (!entry) {
      push(run.id, engineOf(run) === 'mobile' ? 'MOBILE_RUN_MISSING' : 'RUN_MISSING', `the query result does not contain the run ${run.id}`);
      continue;
    }
    const listed = new Set((entry.evidence?.files ?? []).map((f) => f.file));
    for (const f of entry.evidence?.files ?? []) {
      if (typeof f.sha256 !== 'string' || !SHA256_HEX.test(f.sha256)) {
        push(run.id, 'DIGEST_INVALID', `the evidence entry ${f.file} has no valid SHA-256`);
      }
    }
    if (folderOf) {
      const folder = folderOf(run);
      if (folder) {
        for (const f of collectEvidence(folder)) {
          if (!listed.has(f.file)) {
            push(run.id, 'EVIDENCE_FILE_MISSING', `the evidence file ${f.file} is on disk but not in the query result`);
          }
        }
      }
    }
  }
  return { ok: violations.length === 0, violations };
}

/**
 * The ONE evidence inventory across engines.
 *
 * Every entry carries its run, engine, surface, relative file, size and
 * SHA-256. An entry whose digest is missing or malformed is REFUSED -- the
 * function throws instead of producing an inventory that looks complete
 * but cannot be verified.
 *
 * The set digest uses the ATS-209 formula over `<runId>/<file>` qualified
 * names, so two inventories of the same evidence are identical.
 */
export function unifiedEvidenceManifest({ runs, folderOf } = {}) {
  return assembleUnifiedInventory(unifiedEvidenceQuery({ runs, folderOf }));
}

/**
 * Fold a unified query result into the one inventory. Split out of
 * `unifiedEvidenceManifest` so the refusal path (an entry without a valid
 * SHA-256) is directly testable: the negative controls hand it a mutated
 * query result and it must throw.
 */
export function assembleUnifiedInventory(query) {
  const entries = [];
  for (const r of query?.runs ?? []) {
    for (const f of r.evidence?.files ?? []) {
      if (typeof f.sha256 !== 'string' || !SHA256_HEX.test(f.sha256)) {
        throw new MobileArchiveError('MOBILE_EVIDENCE_DIGEST_INVALID', `the evidence entry ${r.runId}/${f.file} has no valid SHA-256`, { runId: r.runId, file: f.file });
      }
      entries.push({ runId: r.runId, engine: r.engine, surface: r.surface, file: f.file, size: f.size, sha256: f.sha256 });
    }
  }
  entries.sort((a, b) => (`${a.runId}/${a.file}` < `${b.runId}/${b.file}` ? -1 : 1));
  return {
    version: 1,
    runs: query.runs.map((r) => ({ runId: r.runId, engine: r.engine, surface: r.surface, status: r.status, attemptsCount: r.attempts.length, verified: r.verified })),
    entries,
    count: entries.length,
    totalBytes: entries.reduce((n, e) => n + (Number(e.size) || 0), 0),
    setDigest: evidenceSetDigest(entries.map((e) => ({ file: `${e.runId}/${e.file}`, sha256: e.sha256, size: e.size }))),
  };
}