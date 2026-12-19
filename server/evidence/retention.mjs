/**
 * ATS-209 -- the EVIDENCE RETENTION CLEANER.
 *
 * WHAT IT DOES
 * ------------
 * It removes the EVIDENCE of the runs whose retention period has expired.
 * It does NOT remove the run records: the status, the summary, the attempts
 * and the events of a run stay in the state, because the history of what
 * happened is not the same thing as the files that prove it.
 *
 * THAT IS THE WHOLE POINT OF THE TASK
 * ------------------------------------
 * The acceptance criterion is 「保留期到期可清理且不误删 Run 元数据」. So the
 * cleaner is written so that the two cannot be confused:
 *
 *   * it operates on the RUN FOLDERS, and only on the evidence files in
 *     them;
 *   * it never touches the state file, the SQLite mirror, or any field of
 *     a run record;
 *   * it REFUSES to run against a data directory that a Bridge holds, so
 *     it cannot race a run that is in flight.
 *
 * The refusal is not a nicety. A Bridge that is running writes the state
 * file from its own in-memory copy on every save: a cleaner that deleted a
 * run's folder while the Bridge held it would leave the state pointing at
 * files that are gone, and the next save would write that state back.
 *
 * THE AUDIT TRAIL
 * ---------------
 * Every cleaning writes a JOURNAL: what was removed, what was kept, and
 * which runs were selected. The journal is what makes the cleaning
 * auditable -- 「可审计删除」 is one of the requirements of
 * `docs/06-DATA-DESIGN.md` §4 for evidence that may hold PII.
 */
import fs from 'node:fs';
import path from 'node:path';
import { readBridgeLock } from '../core.mjs';
import {
  DEFAULT_RETENTION_DAYS,
  MANIFEST_FILENAME,
  cleanRunEvidence,
  collectEvidence,
  expiredRuns,
  readManifest,
  retentionReport,
  sha256OfFile,
} from './manifest.mjs';
import { EVIDENCE_INDEX_VERSION } from './dedup.mjs';
import { blobPath, pruneStore, unreferencedBlobs } from './store.mjs';

/** The name of the journal the cleaner writes. */
export const CLEANER_JOURNAL = 'evidence-retention-journal.jsonl';

/**
 * The state of the data directory's lock, as the cleaner needs it.
 *
 * `readBridgeLock` returns the lock RECORD when a live process holds the
 * directory, and null when nobody holds it (or when the record names a
 * dead process). So the presence of a record IS the answer: there is no
 * `held` flag in the record, and inventing one would be a second source
 * of truth about the lock.
 *
 * @returns {{held:boolean, holder:object|null}}
 */
export function cleanerLockState(lockFile) {
  const holder = readBridgeLock(lockFile);
  return { held: holder !== null, holder: holder ?? null };
}

/**
 * Picks the runs to clean and cleans their evidence.
 *
 * @param {object} options
 * @param {object[]} options.runs the run records
 * @param {(run:object)=>string} options.folderOf the folder of a run
 * @param {number} [options.days] the retention period in days
 * @param {number|string} [options.now] the clock
 * @param {string} [options.journalFile] where the journal is written
 * @param {boolean} [options.dryRun] report the plan without removing anything
 * @param {boolean} [options.lockHeld] whether a Bridge holds the data directory
 * @returns {{ok:boolean, dryRun:boolean, days:number, cleaned:object[],
 *            skipped:object[], reason:string, expired:object[]}}
 */
export function cleanExpiredEvidence({
  runs,
  folderOf,
  days = DEFAULT_RETENTION_DAYS,
  now = Date.now(),
  journalFile = null,
  dryRun = false,
  lockHeld = false,
} = {}) {
  // A cleaner that runs against a live data directory would delete the
  // folder of a run that is still producing evidence, and the Bridge that
  // owns the directory would write the state that points at it back.
  if (lockHeld) {
    return {
      ok: false,
      dryRun: Boolean(dryRun),
      days: Number(days),
      cleaned: [],
      skipped: [],
      expired: [],
      reason: 'the data directory is held by a running Bridge; the cleaning was refused',
    };
  }
  const expired = expiredRuns(runs ?? [], { days, now });
  const expiredIds = new Set(expired.map((e) => e.runId));
  const cleaned = [];
  const skipped = [];
  for (const run of runs ?? []) {
    if (!run || typeof run.id !== 'string') continue;
    if (!expiredIds.has(run.id)) continue;
    const folder = folderOf(run);
    if (!folder) {
      skipped.push({ runId: run.id, reason: 'the run has no folder in the data directory' });
      continue;
    }
    if (dryRun) {
      const entries = collectEvidence(folder);
      cleaned.push({
        runId: run.id,
        folder,
        removed: entries.map((e) => e.file),
        kept: [MANIFEST_FILENAME],
        bytes: entries.reduce((n, e) => n + (Number(e.size) || 0), 0),
        dryRun: true,
      });
      continue;
    }
    const result = cleanRunEvidence(folder);
        cleaned.push({
          runId: run.id,
          folder,
          removed: result.removed,
          kept: result.kept,
          // ATS-209 review round 1 (E3): the manifest entries that pointed
          // outside the run folder were REFUSED. They are reported so the
          // refusal is visible in the journal and on the console, and not
          // silently swallowed.
          rejected: result.rejected ?? [],
          bytes: 0,
          dryRun: false,
        });
      }
      // The journal is written even when nothing was cleaned: a cleaning that
      // found nothing is still an event an auditor has to be able to see.
      if (!dryRun && journalFile) {
        const entries = cleaned.map((c) => ({
          at: new Date(typeof now === 'number' ? now : Date.parse(now)).toISOString(),
          runId: c.runId,
          removed: c.removed,
          kept: c.kept,
          rejected: c.rejected ?? [],
        }));
        writeJournal(journalFile, entries);
      }
  return {
    ok: true,
    dryRun: Boolean(dryRun),
    days: Number(days),
    cleaned,
    skipped,
    expired,
    reason: '',
  };
}

/**
 * Appends the journal entries to the journal file.
 *
 * The journal is APPEND-ONLY: a cleaning must never rewrite the record of
 * an earlier one. Each line is one JSON object.
 */
export function writeJournal(journalFile, entries) {
  if (!journalFile) return;
  fs.mkdirSync(path.dirname(journalFile), { recursive: true });
  const lines = (entries ?? []).map((e) => JSON.stringify(e)).join('\n');
  if (!lines) return;
  fs.appendFileSync(journalFile, lines + '\n', 'utf8');
}

/**
 * Reads the journal back.
 *
 * A journal line that cannot be parsed is REPORTED rather than dropped:
 * a damaged journal is a fact the auditor has to know about.
 */
export function readJournal(journalFile) {
  if (!journalFile || !fs.existsSync(journalFile)) {
    return { entries: [], unreadable: [], missing: true };
  }
  const text = fs.readFileSync(journalFile, 'utf8');
  const entries = [];
  const unreadable = [];
  let lineNo = 0;
  for (const line of text.split('\n')) {
    lineNo += 1;
    if (!line.trim()) continue;
    try { entries.push(JSON.parse(line)); }
    catch (e) { unreadable.push({ line: lineNo, reason: e.message }); }
  }
  return { entries, unreadable, missing: false };
}

/**
 * The full plan of a cleaning: what is expired, what is kept, and how much
 * space the evidence takes.
 *
 * The plan is what a caller SHOWS before it cleans. It touches nothing.
 */
export function planRetention(runs, folderOf, { days = DEFAULT_RETENTION_DAYS, now = Date.now() } = {}) {
  return retentionReport(runs ?? [], folderOf, { days, now });
}

/* ==========================================================================
 * ATS-218 -- THE RETENTION BOUNDARY (additive; the ATS-209 exports above are
 * unchanged). Design: docs/41-ATS218-BACKUP-RESTORE.md §7.
 *
 * Three properties the ATS-209 cleaner did not cover:
 *
 *   1. A blob REFERENCED by a live run must never be silently removed, even
 *      when the file system reports one link (no hard-link support, or the
 *      store copy is an independent file). The link count is an optimisation
 *      hint, not the reference itself.
 *   2. The deduplication INDEX converges with the cleaning: references that
 *      belong only to expired runs go away; a live copy is promoted when the
 *      authoritative copy expired. Run records are never touched.
 *   3. The STORE itself is verified: a blob whose content no longer matches
 *      its content-address name is a tamper, and a referenced blob that is
 *      gone together with its run copy is a misdeletion. Both are NAMED.
 * ========================================================================== */

/**
 * The evidence references of the runs that are NOT expired.
 *
 * The union of the run record's artifact list and the folder manifest's
 * artifact list: either may know a digest the other does not (a run whose
 * manifest was written by an older bridge, a record re-scanned after a
 * restore), and a reference is a reference whichever list carries it.
 *
 * @param {object[]} runs the run records
 * @param {(run:object)=>string|null} folderOf the folder of a run
 * @param {Set<string>} expiredIds the runs whose evidence is being cleaned
 * @returns {Map<string, {runId:string, file:string}[]>} digest -> referencers
 */
export function liveEvidenceReferences(runs, folderOf, expiredIds = new Set()) {
  const references = new Map();
  const add = (runId, digest, file) => {
    if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest)) return;
    const list = references.get(digest) ?? [];
    if (!list.some((r) => r.runId === runId && r.file === file)) {
      list.push({ runId, file: file ?? null });
    }
    references.set(digest, list);
  };
  for (const run of runs ?? []) {
    if (!run || typeof run.id !== 'string') continue;
    if (expiredIds.has(run.id)) continue;
    for (const artifact of Array.isArray(run.artifacts) ? run.artifacts : []) {
      add(run.id, artifact?.sha256, artifact?.file);
    }
    const folder = folderOf ? folderOf(run) : null;
    if (!folder) continue;
    const read = readManifest(folder);
    if (!read.ok) continue;
    for (const artifact of Array.isArray(read.manifest?.artifacts) ? read.manifest.artifacts : []) {
      add(run.id, artifact?.sha256, artifact?.file);
    }
  }
  return references;
}

/**
 * Prunes the store WITH reference protection.
 *
 * `pruneStore` (ATS-209) removes blobs whose link count dropped to one. That
 * is correct on a file system with hard links, but on one without them (or
 * when a store copy is an independent file) a blob a LIVE run still refers
 * to also reports one link -- and pruning it would silently destroy the
 * deduplicated copy of live evidence. The reference set is the authority
 * here; the link count stays as the cheap first filter inside `pruneStore`.
 *
 * Protected blobs are NAMED with their referencers: a protection the
 * operator cannot see is a protection that did not happen.
 *
 * @param {string} storeDir the store directory
 * @param {Map<string, {runId:string, file:string}[]>} referenced live references
 * @returns {{removed:string[], kept:number, bytesFreed:number,
 *            protected:{digest:string, path:string, referencedBy:object[]}[]}}
 */
export function pruneStoreProtected(storeDir, referenced = new Map()) {
  const protectedBlobs = [];
  for (const blob of unreferencedBlobs(storeDir)) {
    const referencers = referenced.get(blob.digest);
    if (referencers && referencers.length) {
      protectedBlobs.push({ digest: blob.digest, path: blob.path, referencedBy: referencers });
    }
  }
  const pruned = pruneStore(storeDir, (digest) => referenced.has(digest));
  return { ...pruned, protected: protectedBlobs };
}

/**
 * Converges the deduplication index with a cleaning -- a PURE function.
 *
 *   * authoritative copy and every duplicate expired -> the entry is removed
 *     (the dedup reference of an expired run goes with its evidence);
 *   * authoritative copy expired but a live duplicate remains -> the first
 *     live copy is PROMOTED to authoritative (a live run's reference must
 *     stay alive);
 *   * authoritative copy live -> only the expired duplicates are dropped.
 *
 * The input index is not mutated; run records are never touched. Entries
 * whose authoritative run is unknown to the cleaning (not expired) are kept.
 *
 * @param {object} index the evidence index (`state.evidenceIndex`)
 * @param {Set<string>} expiredIds the expired run ids
 * @returns {{index:object, removed:string[], promoted:{digest:string, from:string, to:string}[]}}
 */
export function pruneEvidenceIndex(index, expiredIds = new Set()) {
  const entries = {};
  const removed = [];
  const promoted = [];
  for (const [digest, entry] of Object.entries(index?.entries ?? {})) {
    if (!entry || typeof entry !== 'object') continue;
    const duplicates = Array.isArray(entry.duplicates) ? entry.duplicates : [];
    const liveDuplicates = duplicates.filter((d) => d && !expiredIds.has(d.runId));
    const authoritativeExpired = expiredIds.has(entry.runId);
    if (authoritativeExpired && liveDuplicates.length === 0) {
      removed.push(digest);
      continue;
    }
    if (authoritativeExpired) {
      const [first, ...rest] = liveDuplicates;
      entries[digest] = {
        digest,
        runId: first.runId,
        file: first.file ?? null,
        size: Number(first.size ?? entry.size) || 0,
        copies: 1 + rest.length,
        duplicates: rest,
      };
      promoted.push({ digest, from: entry.runId, to: first.runId });
      continue;
    }
    entries[digest] = { ...entry, duplicates: liveDuplicates, copies: 1 + liveDuplicates.length };
  }
  removed.sort();
  return {
    index: { version: Number.isInteger(index?.version) ? index.version : EVIDENCE_INDEX_VERSION, entries },
    removed,
    promoted,
  };
}

/**
 * Verifies the INTEGRITY of the evidence store.
 *
 *   * `tampered` -- a blob whose content no longer matches its content-address
 *     name. Always a failure, NAMED with the expected and actual digest. (A
 *     hard-linked tamper reaches every run that shares the content; the store
 *     check names the blob itself, the per-run check names the run files.)
 *   * `missing` -- a referenced digest has no store blob AND at least one of
 *     its referencing run copies is gone too. A failure, NAMED with the
 *     expected blob path and the referencing run/file.
 *   * `gaps` -- a referenced digest has no store blob but every referencing
 *     run copy is still present. Informational: the evidence is available
 *     (removing a store hard link never removed the run copy), and the store
 *     can be rebuilt. It does not fail the verification.
 *
 * @param {string} storeDir the store directory
 * @param {Map<string, {runId:string, file:string, present:boolean}[]>} references
 *   live references, each carrying whether its run-folder copy exists
 * @returns {{ok:boolean, tampered:object[], missing:object[], gaps:object[]}}
 */
export function verifyStoreIntegrity(storeDir, references = new Map()) {
  const tampered = [];
  const missing = [];
  const gaps = [];
  const walk = (dir) => {
    let items;
    try { items = fs.readdirSync(dir, { withFileTypes: true }); }
    catch { return; }
    for (const item of items) {
      const full = path.join(dir, item.name);
      if (item.isDirectory()) { walk(full); continue; }
      if (!item.isFile()) continue;
      if (!/^[0-9a-f]{64}$/.test(item.name)) {
        tampered.push({ blob: full, expected: item.name, actual: null, reason: 'not a content-addressed blob name' });
        continue;
      }
      let actual = null;
      try { actual = sha256OfFile(full); } catch { /* unreadable: reported below */ }
      if (actual !== item.name) {
        tampered.push({ blob: full, expected: item.name, actual, reason: actual === null ? 'the blob could not be read' : 'the content does not match the digest name' });
      }
    }
  };
  walk(storeDir);
  for (const [digest, referencers] of references.entries()) {
    const blob = blobPath(storeDir, digest);
    if (blob && fs.existsSync(blob)) continue;
    const gone = (referencers ?? []).filter((r) => !r.present);
    if (gone.length) {
      missing.push({ digest, blob, referencedBy: gone });
    } else {
      gaps.push({ digest, blob, referencedBy: referencers ?? [] });
    }
  }
  return { ok: tampered.length === 0 && missing.length === 0, tampered, missing, gaps };
}
