# Technical Design: `server/ai/diff-review/handler.mjs`

Source: `server/ai/diff-review/handler.mjs`
Source-SHA256: `a597b79c2d5ee015a1f9260aa530399a13054d2a2504b12d0ec2d920b3ac6bd6`
Design authority: `docs/67-ATS407-DIFF-REVIEW.md §2`

## Responsibility

ATS-407 只讀 HTTP handler（contract/review/adopt）；adopt 恆 403，錯誤結構化脫敏。

## Verification

tests/ats407-review-it.test.mjs; tests/w5-integration-routes.test.mjs
