# Test Design: `server/ai/quality-gate/model.mjs`

Source: `server/ai/quality-gate/model.mjs`
Source-SHA256: `8c91192c1af9d07d3c3c24933630bdcc2070ed6fbfb11e1b0d463b36f71c4a37`
Design authority: `docs/69-ATS409-QUALITY-GATE.md` §3

## Test Strategy

Zero-dependency `node --test` UT plus injected-defect negative controls M1–M10 in temporary copies;
real full-chain IT with injected runners in `os.tmpdir()`; the checked-in source is untouched.

## Verification

tests/ats409-quality-gate.test.mjs; tests/ats409-quality-gate-it.test.mjs; tests/ats409-mutation.test.mjs
