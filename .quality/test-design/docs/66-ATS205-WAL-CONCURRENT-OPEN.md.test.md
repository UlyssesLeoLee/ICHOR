# Test Design: `docs/66-ATS205-WAL-CONCURRENT-OPEN.md`

Source: `docs/66-ATS205-WAL-CONCURRENT-OPEN.md`
Source-SHA256: `1daa76235a4f704f5da08f1c7d76dbf68600deda902324ac01c98cd9925cc537`

## Responsibility

ATS-205 竞态修复設計契約. Reviewed under W4 code-review follow-up; authority is the corresponding design document and committed evidence log.

## Test Strategy

Zero-dependency `node --test` targeted files only: tests/sqlite.test.mjs, tools/wal-probes/negative-control.mjs. Negative controls use injected defects in temporary copies; the checked-in source is untouched.
