# Test Design: `docs/69-ATS416-ASSERTION-GUARD.md`

Source: `docs/69-ATS416-ASSERTION-GUARD.md`
Source-SHA256: `563a6181e1b9df90a1523bb569ce7016a0a8b344bea9d78bfc1c1c76e6609a85`
Design authority: `docs/69-ATS416-ASSERTION-GUARD.md` §4

## Test Strategy

Zero-dependency `node --test` targeted suites (UT, real full-chain IT, M1–M13 injected-defect negative controls in `os.tmpdir()` temporary copies with CRLF→LF normalization) plus read-only probe and static guard. The checked-in source is never mutated.

## Verification

tests/ats416-assertion-guard.test.mjs; tests/ats416-assertion-guard-it.test.mjs; tests/ats416-mutation.test.mjs; docs/evidence/ATS-416/
