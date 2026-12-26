# Test Design: `apps/studio/app/components/diff-review/columns.mjs`

Source: `apps/studio/app/components/diff-review/columns.mjs`
Source-SHA256: `1c785b32e4332ea289965d55cbca8c3a033be10ce0d545b85fa30e87685f74bf`
Design authority: `apps/studio/app/components/diff-review/README.md`

## Test Strategy

Zero-dependency `node --test` targeted suites and injected-defect negative controls in temporary copies; the checked-in source is untouched.

## Verification

tests/ats407-view.test.mjs; tests/ats407-view-mutation.test.mjs
