# Technical Design: `server/evidence/retention.mjs` — ATS-218 extension

Source: `server/evidence/retention.mjs` (ATS-209 baseline; ATS-218 adds exports only)

## Responsibility

ATS-209 baseline (unchanged): the retention cleaner removes the EVIDENCE of
expired runs, never the run records, and journals every cleaning.

ATS-218 adds the retention BOUNDARY (design: `docs/41-ATS218-BACKUP-RESTORE.md`
§7): reference-aware store pruning, dedup-index convergence, and store
integrity verification. The existing exports (`cleanExpiredEvidence`,
`cleanerLockState`, `writeJournal`, `readJournal`, `planRetention`,
`CLEANER_JOURNAL`) keep their signatures and behaviour byte-for-byte.

## New exports

- `liveEvidenceReferences(runs, folderOf, expiredIds)` →
  `Map<digest, [{runId,file}]>` from the artifacts of NON-expired runs
  (run record + folder manifest union).
- `pruneStoreProtected(storeDir, referenced)` →
  `{removed, kept, bytesFreed, protected[]}`. A blob referenced by a live run
  is never removed even when `nlink==1`; protected blobs are NAMED with
  their referencers (no silent skip). Expired references do not protect.
- `pruneEvidenceIndex(index, expiredIds)` → `{index, removed, promoted}`.
  Pure: all-expired entries are removed; a live duplicate is promoted when
  the authoritative copy expired; live-authoritative entries only drop
  expired duplicates. Run records are never touched.
- `verifyStoreIntegrity(storeDir, references)` →
  `{ok, tampered[], missing[], gaps[]}`. Tamper = blob content differs from
  its content-address name (always fails, named). Missing = a referenced
  digest has no store blob AND its run-folder copy is gone (fails, named).
  Gap = the run-folder copy still exists (informational; evidence available).

## CLI orchestration (`tools/evidence_retention.mjs`)

`clean` calls the unchanged cleaner, then `pruneStoreProtected`, then
`pruneEvidenceIndex`; the state file is rewritten atomically
(`writeFileDurably`) ONLY when the index changed, and only the
`evidenceIndex` field differs. The journal gains one
`kind:'retention-boundary'` summary line. `verify` appends the store
integrity check; cleaned files do not count as references (ATS-209 E7).