# Test Design: `apps/studio/app/globals.css`

Source: `apps/studio/app/globals.css`
Source-SHA256: `aaf9baa54af975b9764bccea93e6b1758689ea381e090e8bc2c3c695a0c2d1d1`
Design authority: `docs/63-ATS313-WORKBENCH-IA.md`

## Test Strategy

Zero-dependency `node --test` targeted suites and injected-defect negative controls in temporary copies; the checked-in source is untouched.

## Verification

tests/ats313-view.test.mjs; tests/workbench-state.test.mjs
