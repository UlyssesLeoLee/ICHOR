# Test Design: `server/sqlite/db.mjs`

Source: `server/sqlite/db.mjs`
Source-SHA256: `2fbafdbaea62d8971f895f9416038ee156a2fe1fa0b4f06ff6d2b1db277629cd`

## Responsibility

ATS-205 SQLite 打开与事务竞态修复. Reviewed under W4 code-review follow-up; authority is the corresponding design document and committed evidence log.

## Test Strategy

Zero-dependency `node --test` targeted files only: tests/sqlite.test.mjs, tools/wal-probes/negative-control.mjs. Negative controls use injected defects in temporary copies; the checked-in source is untouched.
