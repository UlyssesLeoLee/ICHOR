# Test Design: `tools/restore_state.mjs`

Tests: `tests/ats218-cli.test.mjs`, `tests/ats218-bridge.test.mjs`,
`tools/ats218-probes/st-ats218.mjs`.

## Cases

- `--dry-run` exits 0 and writes nothing (target absent afterwards).
- Restore to an isolated directory exits 0; a real Bridge started on it
  serves the run record (status/summary/events), the evidence verification
  (verified), and the attachment bytes (SHA-256 equal to the archived one).
- Non-empty target without `--replace`: exit 1, target byte-identical.
- `--replace`: old directory preserved at `<target>.pre-restore-*`.
- Live Bridge on the target: exit 3, target untouched.
- Ambiguous parent (two committed backups): exit 1 listing candidates.
- Partial/tampered backup (a file deleted or rewritten after the backup):
  exit 1 naming the file; target untouched.
- Interrupted `.backup-tmp-*` as --backup: exit 1.