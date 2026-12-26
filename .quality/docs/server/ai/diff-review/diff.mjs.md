# Technical Design: `server/ai/diff-review/diff.mjs`

Source: `server/ai/diff-review/diff.mjs`
Source-SHA256: `d99c96261161352907996602528a54f8aba3191dc8781b480aee040819a0ec45`
Design authority: `docs/67-ATS407-DIFF-REVIEW.md §2`

## Responsibility

ATS-407 unified diff 解析與安全相對路徑白名單；拒絕越界、截斷、超長與統計不符。

## Verification

tests/ats407-review.test.mjs; tests/ats407-mutation.test.mjs
