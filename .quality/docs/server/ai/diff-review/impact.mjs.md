# Technical Design: `server/ai/diff-review/impact.mjs`

Source: `server/ai/diff-review/impact.mjs`
Source-SHA256: `e760c492ddf5eca54b0973c375f61667334c0e670b5365c714d0d78e1d1d1967`
Design authority: `docs/67-ATS407-DIFF-REVIEW.md §2`

## Responsibility

ATS-407 影響測試精確匹配：僅用注入清單，無命中如實置 impactedTestsUnknown。

## Verification

tests/ats407-review.test.mjs
