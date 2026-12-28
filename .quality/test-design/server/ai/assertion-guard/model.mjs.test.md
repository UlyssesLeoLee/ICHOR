# Test Design: `server/ai/assertion-guard/model.mjs`

Source: `server/ai/assertion-guard/model.mjs`
Source-SHA256: `7f567eb3c9ca814bef36172ca2615afeb7b3a72320058e44b897f3ca24b0421e`
Design authority: `docs/69-ATS416-ASSERTION-GUARD.md §4`

## Test Strategy

断言 `autoCommit()` / `autoMerge()` / `weakenAssertion()` 恒抛 `ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN`；M7/M8 注入负控红绿成对。

## Verification

tests/ats416-assertion-guard.test.mjs; tests/ats416-mutation.test.mjs
