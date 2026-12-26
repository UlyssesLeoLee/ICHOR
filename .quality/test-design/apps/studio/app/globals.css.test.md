# Test Design: `apps/studio/app/globals.css`

Source: `apps/studio/app/globals.css`
Source-SHA256: `7df3e6eeee7322e4f1b04c59eb5d51c642d5c54bdf6d44b5ceca24e9934ebe1a`
Design authority: `docs/63-ATS313-WORKBENCH-IA.md`

## Test Strategy

Zero-dependency `node --test` targeted suites and injected-defect negative controls in temporary copies; the checked-in source is untouched.

## Verification

tests/ats313-view.test.mjs; tests/workbench-state.test.mjs
