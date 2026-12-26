# Test Design: `server/ai/diff-review/impact.mjs`

Source: `server/ai/diff-review/impact.mjs`
Source-SHA256: `e760c492ddf5eca54b0973c375f61667334c0e670b5365c714d0d78e1d1d1967`
Design authority: `docs/67-ATS407-DIFF-REVIEW.md §2`

## Test Strategy

Zero-dependency `node --test` targeted suites and injected-defect negative controls in temporary copies; the checked-in source is untouched.

## Verification

tests/ats407-review.test.mjs
