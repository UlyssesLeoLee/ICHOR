# Test Design: `server/ai/diff-review/evidence.mjs`

Source: `server/ai/diff-review/evidence.mjs`
Source-SHA256: `0eb743e63a660fea1c4a3ce1dc93050de476373591d9a70d13a74ef1f2031dda`
Design authority: `docs/67-ATS407-DIFF-REVIEW.md §2`

## Test Strategy

Zero-dependency `node --test` targeted suites and injected-defect negative controls in temporary copies; the checked-in source is untouched.

## Verification

tests/ats407-review.test.mjs
