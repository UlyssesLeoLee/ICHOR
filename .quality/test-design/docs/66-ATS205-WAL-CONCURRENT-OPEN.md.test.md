# Test Design: `docs/66-ATS205-WAL-CONCURRENT-OPEN.md`

Source: `docs/66-ATS205-WAL-CONCURRENT-OPEN.md`
Source-SHA256: `e4bc0175ca8ed75b1b82b741938d7932771db3a076ea6a2e3536cc3c979f8394`

## Responsibility

ATS-205 竞态修复設計契約. Reviewed under W4 code-review follow-up; authority is the corresponding design document and committed evidence log.

## Test Strategy

Zero-dependency `node --test` targeted files only: tests/sqlite.test.mjs, tools/wal-probes/negative-control.mjs. Negative controls use injected defects in temporary copies; the checked-in source is untouched.
