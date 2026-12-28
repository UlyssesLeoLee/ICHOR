# Technical Design: `server/ai/assertion-guard/model.mjs`

Source: `server/ai/assertion-guard/model.mjs`
Source-SHA256: `5a4cc178d4698e666bf2d3cc2dedb8e4be1a6348ba5ab2826f55e2cf1bdca562`
Design authority: `docs/69-ATS416-ASSERTION-GUARD.md §2`

## Responsibility

`autoCommit()` / `autoMerge()` / `weakenAssertion()` 恒抛 `ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN`，并转出核心 API。

## Verification

tests/ats416-assertion-guard.test.mjs; tests/ats416-mutation.test.mjs
