# Test Design: `tools/backup_state.mjs`

Tests: `tests/ats218-cli.test.mjs` (real child processes),
`tests/ats218-bridge.test.mjs` (real Bridge holds the lock).

## Cases

- Exit 0 on a healthy data directory; the committed directory matches
  `backup-*` and carries `backup-manifest.json` + `data/state.json`.
- Exit 3 while a live process holds `bridge.lock` (the test process itself
  acquires the lock; the CLI must refuse and name the holder pid).
- Exit 1 on a missing/corrupt state.json; the reason names the file.
- Exit 1 on a plaintext-bearing credentials.json; the secret value appears
  nowhere in stdout/stderr.
- Exit 2 on unknown arguments / missing --out.
- Real-kill interruption: a child killed mid-copy leaves no `backup-*`
  committed directory; restore refuses the leftover `.backup-tmp-*`.