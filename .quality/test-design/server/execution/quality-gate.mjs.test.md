# Test Design: `server/execution/quality-gate.mjs`

Source: `server/execution/quality-gate.mjs`

Source-SHA256: `320b7b68cb4278d6c9764af5884afa9fd062db2baec56ff44962cdb240f697ea`

## Test Strategy

`node:test` unit tests in `tests/ats219-quality-gate.test.mjs` inject fact objects directly (the gate does no I/O). The core rule — an environment-blocked failure is NOT exempted — is attacked by mutation N1 on a worktree copy; N2 attacks the naming of non-covered P0 rows (`tests/ats219-mutation.test.mjs`).

## Test Cases

| Case ID | Input / Setup | Expected Outcome | Test Location |
| --- | --- | --- | --- |
| UT-219-Q01 | all-green facts | verdict=pass, gaps=[], environmentBlocked=0 | `tests/ats219-quality-gate.test.mjs` |
| UT-219-Q02 | one failure kind=environment | review-required; blocked counted AND named (never exempted) | `tests/ats219-quality-gate.test.mjs` |
| UT-219-Q03 | one failure kind=defect | review-required, failureKind=defect | `tests/ats219-quality-gate.test.mjs` |
| UT-219-Q04 | P0 unverified + failed rows | each named in gaps with reasons; summary buckets correct | `tests/ats219-quality-gate.test.mjs` |
| UT-219-Q05 | operations.updated=false | operations-missing gap even when all else green | `tests/ats219-quality-gate.test.mjs` |
| UT-219-Q06 | required section absent | operations-missing gap naming the section | `tests/ats219-quality-gate.test.mjs` |
| UT-219-Q07 | 9 malformed fact shapes (null, count mismatch, failures/fail mismatch, unknown kind, empty P0, duplicate key, unknown bucket, non-boolean updated) | all throw INVALID_GATE_INPUT — never silently green | `tests/ats219-quality-gate.test.mjs` |
| UT-219-Q08 | mixed gaps, two runs | deterministic order (kind, then key), identical output | `tests/ats219-quality-gate.test.mjs` |
| UT-219-Q09 | 148-test regression with 4 environment failures | summary echoes counts untouched; review-required | `tests/ats219-quality-gate.test.mjs` |

## Boundary & Failure Cases

Empty P0 set is refused (a parser that found nothing must not look like full coverage). `pass+fail+skipped` must equal `total`; `failures.length` must equal `fail`.

## Regression Scope

Mutations N1 (exempt environment) and N2 (never name non-covered P0) must go RED on copies while the original stays GREEN (`tests/ats219-mutation.test.mjs`). The gate consumes the SUMMARY line of `tools/ats219-probes/rtm-p0-check.mjs`; the probe's own discrimination is N3 (parser drops the NFR segment).