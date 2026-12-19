# Technical Design: `server/execution/recovery.mjs`

Source: `server/execution/recovery.mjs` (new in ATS-108; design commit precedes implementation)

## Responsibility

The startup recovery decision for runs whose Bridge died, as designed in
`docs/55-ATS108-EXEC-GATE.md` §2.2. The recovery SET explicitly includes
`cancelling` (WBS risk B-03). Measured current state: the inline recovery in
server/index.mjs:323 already includes cancelling (fixed by 509dd12 before
this task); this module formalizes the decision so the regression and the
mutation negative control have a stable, testable anchor.

## Dependencies

- Upstream: `./model.mjs` (`RUN_STATUS`, `isTerminalRunStatus`,
  `replayEvents`, `EVENT_TYPE` — read-only reuse of the ATS-208 model).
- Downstream: `server/index.mjs` via the integrator wiring (docs/55 §5.2),
  `tests/ats108-recovery.test.mjs`, `tests/ats108-bridge-it.test.mjs`,
  `tests/ats108-mutation.test.mjs`.

## Public Contract

- `RECOVERY_SET`: frozen `['queued','running','cancelling']`, equal to the
  non-terminal statuses of the model (asserted by UT).
- `planRunRecovery(run, logged)`: log-terminal → `adopt` (no event appended);
  in-flight (incl. cancelling) → `interrupt`; already-consistent terminal or
  unknown → `none`.
- `recoverRuns(runs, { writeEvent, now, collectResults, replay, reason })`:
  applies the plans, returns `{ recovered, problems }`; a second call over
  the same store performs ZERO writes (idempotent terminal operations).
  The event is written BEFORE the status changes; a missing summary is
  collected, and a failed collection is recorded as `reportWarning`.