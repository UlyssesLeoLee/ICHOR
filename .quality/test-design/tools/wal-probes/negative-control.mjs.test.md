# Test Design: `tools/wal-probes/negative-control.mjs`

Source: `tools/wal-probes/negative-control.mjs`
Source-SHA256: `7f80ea38b813e97b73db12effd8148d9747741ed7c6f1d7e401d6cbb5eab37c7`

## Responsibility

ATS-205 真错误签名并发红绿负控. Reviewed under W4 code-review follow-up; authority is the corresponding design document and committed evidence log.

## Test Strategy

Zero-dependency `node --test` targeted files only: docs/evidence/WAL-CONCURRENT/03-negative-control.log. Negative controls use injected defects in temporary copies; the checked-in source is untouched.
