# Test Design: `server/evidence/backup.mjs`

Tests: `tests/ats218-backup.test.mjs` (UT), `tests/ats218-cli.test.mjs` (IT),
`tests/ats218-bridge.test.mjs` (IT, real Bridge), `tools/ats218-probes/st-ats218.mjs` (ST).

## UT cases

- Snapshot scope: state.json / metadata.db / runs / evidence-store /
  retention journal / credentials.json included; bridge.lock, *.tmp,
  -wal/-shm excluded; symlinks skipped and recorded.
- Manifest: every copied file carries the SHA-256 of the COPY; sizes match.
- Hard links broken: backup blob is an independent file (nlink 1), a later
  in-place tamper of the live blob does not change the backup.
- Lock: a live holder refuses the backup (BRIDGE_ALREADY_RUNNING); the lock
  is released on success and on failure.
- Interruption: `onBeforeCommit` throwing leaves NO committed backup and no
  temp tree; a real killed child process (IT) leaves only `.backup-tmp-*`,
  which `resolveBackupDir` refuses.
- Credentials: a plaintext-bearing index refuses the backup; the secret
  string appears nowhere in the error, stdout/stderr or manifest.
- verifyBackup: intact ok; changed/missing/extra files named; unsafe paths
  (`..`, absolute, drive) refused; `complete:false` refused; corrupt state
  refused; broken run evidence refused.
- resolveBackupDir: single committed backup ok; ≥2 ambiguous refused;
  tmp-only refused.
- restoreBackup: dry-run writes nothing; isolated restore reproduces run
  records and verified evidence; non-empty target refused without replace;
  replace moves the old tree aside intact; live-lock target refused;
  overlapping target/backup refused; partial backup refused with the target
  untouched.

## Mutation negative controls

M2 (verify skips digests), M3 (restore skips the target lock), M4 (commit
point non-atomic) must each turn the matching case red on a scratch copy;
the pristine copy stays green. Both outcomes are logged in
`docs/evidence/ATS-218/06-mutants.log`.