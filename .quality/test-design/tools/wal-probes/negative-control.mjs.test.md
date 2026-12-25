# Test Design: `tools/wal-probes/negative-control.mjs`

Source: `tools/wal-probes/negative-control.mjs`
Source-SHA256: `439abfbe4f3cbfc3f9b8a2645809378c05f9ecbc28c3a303b66576ab5e3e6e8c`

## Responsibility

ATS-205 真错误签名并发红绿负控. Reviewed under W4 code-review follow-up; authority is the corresponding design document and committed evidence log.

## Test Strategy

Zero-dependency `node --test` targeted files only: docs/evidence/WAL-CONCURRENT/03-negative-control.log. Negative controls use injected defects in temporary copies; the checked-in source is untouched.
