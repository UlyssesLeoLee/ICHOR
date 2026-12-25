# Test Design: `docs/65-ATS412-EVALSET.md`

Source: `docs/65-ATS412-EVALSET.md`
Source-SHA256: `bbac09dcedcf349c7063586a464b87fe7e9c06276ee7de142d99ff73d244c30b`

## Responsibility

ATS-412 設計契約. Reviewed under W4 code-review follow-up; authority is the corresponding design document and committed evidence log.

## Test Strategy

Zero-dependency `node --test` targeted files only: tests/ats412-*.test.mjs. Negative controls use injected defects in temporary copies; the checked-in source is untouched.
