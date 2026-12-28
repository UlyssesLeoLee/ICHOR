# Test Design: `server/sqlite/db.mjs`

Source: `server/sqlite/db.mjs`
Source-SHA256: `4c7f3b1b619c760fa19f4c7d742b3a6850e6e0b158639b1652b3c9c3d5821b06`

## Responsibility

ATS-205 SQLite 打开与事务竞态修复. Reviewed under W4 code-review follow-up; authority is the corresponding design document and committed evidence log.

## Test Strategy

Zero-dependency `node --test` targeted files only: tests/sqlite.test.mjs, tools/wal-probes/negative-control.mjs. Negative controls use injected defects in temporary copies; the checked-in source is untouched.
