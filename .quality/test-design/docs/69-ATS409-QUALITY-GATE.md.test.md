# Test Design: `docs/69-ATS409-QUALITY-GATE.md`

Source: `docs/69-ATS409-QUALITY-GATE.md`
Source-SHA256: `b0468e10ba69f2281688049c6d9af43b29eb1929a456ba764c00e32941b36ac6`
Design authority: `docs/69-DEV-WBS-2026-12-W7.md §2.1` / `docs/69-ATS409-QUALITY-GATE.md` §5

## Test Strategy

Zero-dependency `node --test` targeted suites, real full-chain IT with injected runners in
`os.tmpdir()`, real HTTP with `freePort()` + `ATS_DATA_DIR` + `ATS_PORT`, and injected-defect
negative controls M1–M12 in temporary copies (LF-normalized anchors under `core.autocrlf=true`);
the checked-in source is untouched.

## Verification

tests/ats409-quality-gate.test.mjs; tests/ats409-quality-gate-it.test.mjs; tests/ats409-mutation.test.mjs; docs/evidence/ATS-409/
