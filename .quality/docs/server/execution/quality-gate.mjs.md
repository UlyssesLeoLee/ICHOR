# Technical Design: `server/execution/quality-gate.mjs`

Source: `server/execution/quality-gate.mjs` (new in ATS-219; design commit cac0b60 precedes implementation)

## Responsibility

The v0.2.0 release quality gate as a PURE decision, designed in
`docs/56-ATS219-QUALITY-GATE.md` §2.1. It is handed already-collected facts
(regression transcript summary, RTM P0 coverage rows, operations-doc
checklist) and decides `pass` or `review-required`, naming every gap. It
never runs tests and never reads the disk, so the decision is unit-testable
and mutation-checkable.

## Dependencies

- Upstream: none (no imports; facts are injected).
- Downstream: `tools/ats219-probes/rtm-p0-check.mjs` (produces the RTM
  facts), `tests/ats219-quality-gate.test.mjs`,
  `tests/ats219-mutation.test.mjs`, the WBS note (via the evidence logs).

## Public Contract

### `evaluateQualityGate({ regression, rtm, operations })`

Returns `{ verdict, gaps, environmentBlocked, summary }`.

- `verdict='pass'` iff fail=0 AND every P0 bucket=covered AND
  operations.updated AND every required section present. Otherwise
  `review-required` (the machine form of 待审核).
- An `environment`-kind failure is counted in `environmentBlocked` for the
  WBS note but NEVER exempts the verdict (mutation N1 attacks exactly this).
- `gaps` names every failed test, every non-covered P0 (with reasons), and
  every missing operations item; deterministic order (kind, then key).
- Malformed facts throw `INVALID_GATE_INPUT` (counts must add up, failures
  must name every failure, P0 set must be non-empty and duplicate-free).