# Technical Design: `tools/restore_state.mjs`

Source: `tools/restore_state.mjs` (new in ATS-218)

## Responsibility

CLI shell over `server/evidence/backup.mjs` `resolveBackupDir` /
`verifyBackup` / `restoreBackup`. Usage:

```
node tools/restore_state.mjs --backup <dir> --target <dir> [--dry-run] [--replace]
```

Exit codes: 0 success (dry-run included); 1 refusal/failure (problems named
per file); 2 usage error; 3 the target is held by a live Bridge.

## Contract

- Verification (manifest + every SHA-256 + state schema + per-run evidence)
  runs BEFORE any write; `--dry-run` stops after the plan.
- Default target must be absent or empty; `--replace` moves the old directory
  aside to `<target>.pre-restore-<stamp>` and never deletes it.
- Partial, tampered, ambiguous or interrupted backups are refused; the
  target is untouched on every refusal.
- Restored data is usable: run records, attachment references and the audit
  trail verify on a real Bridge started against the restored directory.