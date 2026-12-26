# Test Design: `docs/68-ATS408-APPROVAL-LOOP.md`

Source: `docs/68-ATS408-APPROVAL-LOOP.md`
Source-SHA256: `0c19740e10b491e9af98c923d49f47dd604ab98a44aecb92ed11e88792ab4d27`
Design authority: `docs/68-DEV-WBS-2026-12-W6.md §2` / `docs/68-ATS408-APPROVAL-LOOP.md` §5

## Test Strategy

Zero-dependency `node --test` targeted suites, real full-chain IT with injected runners in
`os.tmpdir()`, real HTTP with `freePort()` + `ATS_DATA_DIR` + `ATS_PORT`, and injected-defect
negative controls M1–M12 in temporary copies (LF-normalized anchors under `core.autocrlf=true`);
the checked-in source is untouched.

## Verification

tests/ats408-approval.test.mjs; tests/ats408-approval-it.test.mjs; tests/ats408-mutation.test.mjs; docs/evidence/ATS-408/
