# Test Design: `server/ai/diff-review/diff.mjs`

Source: `server/ai/diff-review/diff.mjs`
Source-SHA256: `d99c96261161352907996602528a54f8aba3191dc8781b480aee040819a0ec45`
Design authority: `docs/67-ATS407-DIFF-REVIEW.md §2`

## Test Strategy

Zero-dependency `node --test` targeted suites and injected-defect negative controls in temporary copies; the checked-in source is untouched.

## Verification

tests/ats407-review.test.mjs; tests/ats407-mutation.test.mjs
