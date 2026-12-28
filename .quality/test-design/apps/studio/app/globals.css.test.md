# Test Design: `apps/studio/app/globals.css`

Source: `apps/studio/app/globals.css`
Source-SHA256: `125d44de8042270eecd684d31309e25d2905d995af5135701207643b7c8764d6`
Design authority: `docs/63-ATS313-WORKBENCH-IA.md`

## Test Strategy

Zero-dependency `node --test` targeted suites and injected-defect negative controls in temporary copies; the checked-in source is untouched.

## Verification

tests/ats313-view.test.mjs; tests/workbench-state.test.mjs
