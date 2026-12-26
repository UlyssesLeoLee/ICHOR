# Test Design: `tools/update_wbs_ats407.py`

Source: `tools/update_wbs_ats407.py`
Source-SHA256: `8af2da47bea0d8bb93486d7fd0e027ef5573c2e18130c452a7c383082477f5f9`
Design authority: `docs/67-ATS407-DIFF-REVIEW.md §3`

## Test Strategy

Zero-dependency `node --test` targeted suites and injected-defect negative controls in temporary copies; the checked-in source is untouched.

## Verification

tools/ats501-probes/check-wbs-updaters.sh
