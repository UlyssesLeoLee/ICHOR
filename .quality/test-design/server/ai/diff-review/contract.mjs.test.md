# Test Design: `server/ai/diff-review/contract.mjs`

Source: `server/ai/diff-review/contract.mjs`
Source-SHA256: `38ff8d9bbf8b3e6f022df48f22e2da4873fe26276b766fdea9fb70e9dcc6c103`
Design authority: `docs/67-ATS407-DIFF-REVIEW.md §2`

## Test Strategy

Zero-dependency `node --test` targeted suites and injected-defect negative controls in temporary copies; the checked-in source is untouched.

## Verification

tests/ats407-review.test.mjs
