# Test Design: `tools/ats407-probes/probe-diff-review.mjs`

Source: `tools/ats407-probes/probe-diff-review.mjs`
Source-SHA256: `68a86ac7fdd51831b4939d1853cb92e69c16cab8928d96ab8fbf58977634ec58`
Design authority: `docs/67-ATS407-DIFF-REVIEW.md §3`

## Test Strategy

Zero-dependency `node --test` targeted suites and injected-defect negative controls in temporary copies; the checked-in source is untouched.

## Verification

docs/evidence/ATS-407/01-probe.log
