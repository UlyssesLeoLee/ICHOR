# Technical Design: `server/ai/diff-review/evidence.mjs`

Source: `server/ai/diff-review/evidence.mjs`
Source-SHA256: `0eb743e63a660fea1c4a3ce1dc93050de476373591d9a70d13a74ef1f2031dda`
Design authority: `docs/67-ATS407-DIFF-REVIEW.md §2`

## Responsibility

ATS-407 證據引用收集：只表達可復算事實，不回顯絕對路徑、不偽造外部連結。

## Verification

tests/ats407-review.test.mjs
