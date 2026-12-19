# Technical Design: `tools/backup_state.mjs`

Source: `tools/backup_state.mjs` (new in ATS-218)

## Responsibility

CLI shell over `server/evidence/backup.mjs` `createBackup`. Usage:

```
node tools/backup_state.mjs --data-dir <dir> --out <destDir>
```

`--data-dir` defaults to `$ATS_DATA_DIR` or `~/.ai-test-studio`. Exit codes:
0 success; 1 failure (reason on stderr, named files, no secret values);
2 usage error; 3 a live Bridge holds the data directory.

## Contract

- Prints only paths, counts, bytes and digests — never file contents.
- The committed backup directory is `<out>/backup-<UTC stamp>-<short id>`;
  an interrupted run leaves only `.backup-tmp-*`, which restore refuses.
- Refuses a corrupt/missing `state.json` and a plaintext-bearing credential
  index (fail-closed, names the entry id only).