# Test Design: `docs/64-ATS406-WORKTREE-CANDIDATE.md`

Source: `docs/64-ATS406-WORKTREE-CANDIDATE.md`
Source-SHA256: `df4be38f28a3f53706994a2189009bd469c6a926b7673abf2fb71e622d971f04`

## Responsibility

ATS-406 設計契約. Reviewed under W4 code-review follow-up; authority is the corresponding design document and committed evidence log.

## Test Strategy

Zero-dependency `node --test` targeted files only: tests/ats406-*.test.mjs. Negative controls use injected defects in temporary copies; the checked-in source is untouched.
