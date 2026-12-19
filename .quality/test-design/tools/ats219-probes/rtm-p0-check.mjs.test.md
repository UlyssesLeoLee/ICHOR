# Test Design: `tools/ats219-probes/rtm-p0-check.mjs`

Source: `tools/ats219-probes/rtm-p0-check.mjs`

Source-SHA256: `95f1694b392b529ce01a4ddadfa387f24ce19999d9846f91ec3f0b8b1f62a3cf`

## Test Strategy

The probe reconciles THREE sources read-only: the P0 set parsed from `docs/02-REQUIREMENTS.md` (via `lib-p0.mjs`, SHA256 `b4d65824b08e90e399660147ee1a4b781fe9b07da4064f45d3c9f3c3649006c5`), the coverage matrix (`buildGraph → indexGraph → buildCoverageMatrix`, whose own `reconciliation.ok` must hold), and the mappings in `tests/rtm.json` plus the WBS 需求追踪 sheet6 (read by `read_sheet6.py`, python stdlib via `wbs_common`, never re-saving the workbook).

The bucket distribution is a FACT printed for the quality gate, not a probe pass/fail: unverified P0 makes the GATE review-required, not the probe broken. Exit semantics: broken coverage reconciliation => `RESULT: BROKEN` exit 1; missing mappings (rtm.json or sheet6) => `RESULT: GAPS` exit 1 with the keys NAMED; no gaps => `RESULT: OK` exit 0.

Discrimination: mutation N3 drops the NFR segment from a copy of the parser — the P0=29 assertion must go RED (`tests/ats219-mutation.test.mjs`).

## Test Cases

| Case ID | Input / Setup | Expected Outcome | Test Location |
| --- | --- | --- | --- |
| IT-219-P01 | real docs/02 | exactly 29 P0: FR-001..020 + NFR-001..005/008..011; FR-021/NFR-006 excluded | `tests/ats219-rtm.test.mjs` |
| IT-219-P02 | CRLF markdown with a P1 row | CRLF tolerated, P1 excluded | `tests/ats219-rtm.test.mjs` |
| IT-219-P03 | real probe as child process on the real repo | SUMMARY parses; buckets sum to 29; reconciliation=ok; rtmMissing=0; exit status AGREES with named gaps (gaps => exit 1 + RESULT: GAPS + keys named; none => exit 0) | `tests/ats219-rtm.test.mjs` |

## Boundary & Failure Cases

A P0 absent from the coverage graph is `unverified` with reason `no-chain` (never silently covered). Python unavailable is reported as a named sheet6 gap, not swallowed.

## Regression Scope

`tests/ats219-mutation.test.mjs` N3 (parser mutation). The SUMMARY line is the figure source for `tools/update_wbs_ats219.py` (refuses to write if the log is missing).