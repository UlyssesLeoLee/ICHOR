# Technical Design: `server/evidence/backup.mjs`

Source: `server/evidence/backup.mjs` (new in ATS-218; design commit precedes implementation)

## Responsibility

The consistent-snapshot backup and verified restore of a data directory, as
designed in `docs/41-ATS218-BACKUP-RESTORE.md` §3–§6. The module is the
testable core; `tools/backup_state.mjs` and `tools/restore_state.mjs` are thin
CLIs over it.

## Dependencies

- Upstream (read-only reuse, never modified): `server/core.mjs`
  (`acquireBridgeLock`, `releaseBridgeLock`, `verifyBridgeLock`, `lockPath`,
  `readBridgeLock`, `writeFileDurably`), `server/evidence/manifest.mjs`
  (`sha256OfFile`, `verifyEvidence`), `server/sqlite/db.mjs`
  (`openDatabase`, `closeDatabase`, `sqliteAvailable`, `currentVersion`).
- Downstream: the two CLIs, `tests/ats218-backup.test.mjs`,
  `tests/ats218-cli.test.mjs`, `tests/ats218-bridge.test.mjs`.

## Public Contract

- `createBackup({dataDir, outDir, now, onBeforeCommit})` →
  `{backupDir, files, bytes, manifest}`. Lock-guarded; checkpoint-then-copy;
  hashes the COPIES; manifest written last; atomic rename is the commit
  point; `onBeforeCommit` is a test-only fault hook; failure removes the temp
  tree; the lock is always released.
- `resolveBackupDir(input)` → `{ok, dir, reason, candidates}`. Refuses
  interrupted `.backup-tmp-*`, zero committed backups, and ambiguous parents
  (≥2 candidates).
- `verifyBackup(dir)` → `{ok, problems[], manifest, files, bytes, runs}`.
  Problems are named per file: `missing`, `changed`, `extra`, `unsafe-path`,
  `manifest`, `state`, `evidence`.
- `restoreBackup({backupDir, targetDir, dryRun, replace})` → plan/result.
  Always verifies first; refuses a live-lock target, an overlapping
  target/backup, and a non-empty target without `replace`; `replace` moves
  the old directory aside (never deletes); dry-run writes nothing; the write
  is temp-copy + atomic rename.

## Invariants

- A backup is usable only after the rename; an interrupted run leaves only a
  `.backup-tmp-*` tree, which the resolver refuses.
- Backup copies break hard links (byte copies), so a later tamper of the
  live data cannot reach into the backup.
- Credentials travel as references only; a plaintext-bearing index refuses
  the backup and the value never appears in logs or the manifest.