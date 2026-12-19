# Test Design: `server/execution/recovery.mjs`

Source: `server/execution/recovery.mjs`

Source-SHA256: `f678fc58c880e7ce9a47b25ccd7abf7cb454102206f9aaab8bb56e4ae53ac951`

## Test Strategy

`node:test` unit tests in `tests/ats108-recovery.test.mjs` drive `recoverRuns` with in-memory run stores, a recording `writeEvent`, and injected `replay`/`collectResults`, asserting the event-before-status ordering and zero-write idempotence directly. Real restart integration lives in `tests/ats108-bridge-it.test.mjs` (kill Bridge #1, restart Bridge #2 on the same `ATS_DATA_DIR`, byte-compare history) and in `tools/ats108-probes/probe-b03-cancelling-recovery.mjs` (deterministic crash-window simulation, 3 rounds, running and seeded-cancelling variants).

## Test Cases

| Case ID | Input / Setup | Expected Outcome | Test Location |
| --- | --- | --- | --- |
| UT-108-R01 | RECOVERY_SET vs model statuses | exactly the non-terminal set {queued,running,cancelling} (B-03) | `tests/ats108-recovery.test.mjs` |
| UT-108-R02 | cancelling run, non-terminal log | interrupted with RESTART_REASON | `tests/ats108-recovery.test.mjs` |
| UT-108-R03 | active status but terminal log | log wins: status ADOPTED, nothing appended | `tests/ats108-recovery.test.mjs` |
| UT-108-R04 | interrupt path | event written BEFORE the status mutation (recorded order) | `tests/ats108-recovery.test.mjs` |
| UT-108-R05 | recoverRuns called three times | second and third passes write NOTHING | `tests/ats108-recovery.test.mjs` |
| UT-108-R06 | adopted interrupted run, missing summary | reason attached; summary collected via injected collectResults | `tests/ats108-recovery.test.mjs` |
| UT-108-R07 | collectResults throws | degrades to reportWarning, never a crash | `tests/ats108-recovery.test.mjs` |
| UT-108-R08 | writeEvent refuses the interrupted event | problem reported; run still reaches terminal state | `tests/ats108-recovery.test.mjs` |
| UT-108-R09 | terminal runs / unknown statuses | untouched, zero writes | `tests/ats108-recovery.test.mjs` |
| UT-108-R10 | empty log | no invented status; queued/running still recover to interrupted | `tests/ats108-recovery.test.mjs` |
| IT-108-B04 | Bridge killed mid-run, restarted | run interrupted, replay agrees, history byte-intact | `tests/ats108-bridge-it.test.mjs` |
| IT-108-B05 | seeded cancelling state+event, restart | interrupted (B-03 acceptance) | `tests/ats108-bridge-it.test.mjs` |
| IT-108-B06 | second restart | idempotent: no new events, status stable | `tests/ats108-bridge-it.test.mjs` |

## Boundary & Failure Cases

Terminal runs never get events appended (log-first model, ATS-208). An empty log never invents a terminal status. `planRunRecovery` is pure: adopt / interrupt / none.

## Regression Scope

B-03 (WBS risk column): mutation M1 removes `cancelling` from RECOVERY_SET in a worktree copy — the B-03 assertion must go red; M4 disables the log-terminal guard — appending after a terminal event must go red (`tests/ats108-mutation.test.mjs`). Timeline note: the live `server/index.mjs:323` already includes cancelling (fixed by 509dd12 before this task); this module formalises the behaviour and the mutations prove the regression has teeth. Wiring instructions for the H-lane integrator: docs/55 §5.2.