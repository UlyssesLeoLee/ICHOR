# Test Design: `docs/64-ATS406-WORKTREE-CANDIDATE.md`

Source: `docs/64-ATS406-WORKTREE-CANDIDATE.md`
Source-SHA256: `3ecdaaa18b42718d3a98a04af1a6dd942f89fc9a18395ae86f2d0e2f786c04cf`

## Responsibility

ATS-406 設計契約. Reviewed under W4 code-review follow-up; authority is the corresponding design document and committed evidence log.

## Test Strategy

Zero-dependency `node --test` targeted files only: tests/ats406-*.test.mjs. Negative controls use injected defects in temporary copies; the checked-in source is untouched.
