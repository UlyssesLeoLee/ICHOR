# Test Design: `docs/65-ATS412-EVALSET.md`

Source: `docs/65-ATS412-EVALSET.md`
Source-SHA256: `0aa7be9216d2e960537e9d642ffc40529d5f18c8901ff382601b5a9a37106948`

## Responsibility

ATS-412 設計契約. Reviewed under W4 code-review follow-up; authority is the corresponding design document and committed evidence log.

## Test Strategy

Zero-dependency `node --test` targeted files only: tests/ats412-*.test.mjs. Negative controls use injected defects in temporary copies; the checked-in source is untouched.
