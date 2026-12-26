# Test Design: `server/ai/diff-review/handler.mjs`

Source: `server/ai/diff-review/handler.mjs`
Source-SHA256: `a597b79c2d5ee015a1f9260aa530399a13054d2a2504b12d0ec2d920b3ac6bd6`
Design authority: `docs/67-ATS407-DIFF-REVIEW.md §2`

## Test Strategy

Zero-dependency `node --test` targeted suites and injected-defect negative controls in temporary copies; the checked-in source is untouched.

## Verification

tests/ats407-review-it.test.mjs; tests/w5-integration-routes.test.mjs
