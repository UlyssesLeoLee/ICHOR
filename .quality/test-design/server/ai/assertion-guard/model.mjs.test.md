# Test Design: `server/ai/assertion-guard/model.mjs`

Source: `server/ai/assertion-guard/model.mjs`
Source-SHA256: `5a4cc178d4698e666bf2d3cc2dedb8e4be1a6348ba5ab2826f55e2cf1bdca562`
Design authority: `docs/69-ATS416-ASSERTION-GUARD.md §4`

## Test Strategy

断言 `autoCommit()` / `autoMerge()` / `weakenAssertion()` 恒抛 `ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN`；M7/M8 注入负控红绿成对。

## Verification

tests/ats416-assertion-guard.test.mjs; tests/ats416-mutation.test.mjs
