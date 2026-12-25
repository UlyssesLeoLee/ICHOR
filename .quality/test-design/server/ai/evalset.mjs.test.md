# Test Design: `server/ai/evalset.mjs`

Source: `server/ai/evalset.mjs`

Source-SHA256: `0c74e2524b0ef2a10ca366098ccc965d356da1e9db12dd38217fb6eaa7c3f99f`

## Test Strategy

`node --test`, only targeted files (`tests/ats412-*`). No full suite. The three layers:

1. **UT** (`tests/ats412-evalset.test.mjs`): fixture schema, canonical digests, deterministic replay, pinned observations, pure-data reconciliation, tamper refusal, canary hygiene, static network/port boundary.
2. **IT** (`tests/ats412-evalset-it.test.mjs`): a real `http` server wires `createEvalSetHandlers()` with `freePort()` (no port literal); contract/fixtures/report/reconcile routes; tampered-report POST; temp-dir cleanup; workspace untouched.
3. **Mutation negative controls** (`tests/ats412-evalset-mutation.test.mjs`): each core assertion's support is surgically broken in a temp copy of a source module (relative imports rewritten to absolute file URLs; repository source untouched); the target case MUST turn red while the clean tree keeps it green.

Boundary probe: `node tools/ats412-probes/probe-evalset-boundary.mjs` (static network/port/hygiene checks with three bad-copy negative controls).

## Test Cases

| Case ID | Input / Setup | Expected Outcome | Test Location |
| --- | --- | --- | --- |
| TC-001 | the frozen fixture catalogue | 9 fixtures, 3 closed categories, unique ids, JSON-serialisable, every element frozen, each with an assertion | `tests/ats412-evalset.test.mjs` |
| TC-002 | reversed key order in a fixture / reversed fixture array | identical `digestOfFixture` / `digestOfFixtureSet` | `tests/ats412-evalset.test.mjs` |
| TC-003 | two fresh `run()` calls | bit-for-bit identical reports, allPass | `tests/ats412-evalset.test.mjs` |
| TC-004 | clean run | all nine pinned observations match | `tests/ats412-evalset.test.mjs` |
| TC-005 | clean report through `reconcileReport()` | ok, zero failed checks | `tests/ats412-evalset.test.mjs` |
| TC-006 | tampered verdict / expected / digest / missing case / summary / allPass | reconcile refuses each (assertion weakening is detected) | `tests/ats412-evalset.test.mjs` |
| TC-007 | clean report / contract / GET /fixtures | no canary; metadata carries no `input` and includes per-fixture digest | `tests/ats412-evalset.test.mjs`, `tests/ats412-evalset-it.test.mjs` |
| TC-008 | default subjects | seven local functions; no fetch/process import/port literal | `tests/ats412-evalset.test.mjs` |
| TC-009 | real HTTP server + handler | 200 contract/fixtures/report/reconcile, 400 on missing report, 404 unknown route, canary absent, two reports equal, temp dirs cleaned | `tests/ats412-evalset-it.test.mjs` |
| TC-010 | M1 drop history gate | FP-01 red (clean green) | `tests/ats412-evalset-mutation.test.mjs` |
| TC-011 | M2 drop environment early-return | FP-02 red (clean green) | `tests/ats412-evalset-mutation.test.mjs` |
| TC-012 | M3 refuse every request | FP-03 red (clean green) | `tests/ats412-evalset-mutation.test.mjs` |
| TC-013 | M4 spread extras in budget entry | LK-01 red, canary in audit file (clean green) | `tests/ats412-evalset-mutation.test.mjs` |
| TC-014 | M5 no-op redactSecret | LK-02 red, canary in report (clean green) | `tests/ats412-evalset-mutation.test.mjs` |
| TC-015 | M6 change intent id slice | RG-01 red (clean green) | `tests/ats412-evalset-mutation.test.mjs` |
| TC-016 | M7 change draft template | RG-02 red (clean green) | `tests/ats412-evalset-mutation.test.mjs` |
| TC-017 | M8 invert suspect branch | RG-03 red (clean green) | `tests/ats412-evalset-mutation.test.mjs` |
| TC-018 | M9 echo raw input in harness | LK-03 red, hygiene finds canary (clean green) | `tests/ats412-evalset-mutation.test.mjs` |

## Boundary & Failure Cases

- An unknown `fixture.probe` throws (never returns a silent pass).
- `reconcileReport` on a report with an unknown `fixtureId` or a missing case fails.
- `POST /reconcile` without `{ report }` → 400 `EVALSET_REPORT_REQUIRED`.
- The mutation helper refuses a missing anchor (`mutation anchor not found`), so a stale anchor cannot silently turn a control into a no-op.
- Negative controls N1/N2/N3 of the boundary probe: a `fetch()` copy, a port-literal copy and a canary-injected report MUST each fire their check.

## Regression Scope

- `tests/triage.test.mjs`, `tests/triage-api.test.mjs` (ATS-410), `tests/ats404-planner.test.mjs`, `tests/ats411-*.test.mjs`, `tests/ats414-budget.test.mjs` — the modules whose functions the fixtures pin.
- `tools/ats412-probes/probe-evalset-boundary.mjs` — static boundary regression.

## Evidence

`docs/evidence/ATS-412/` — captured by `capture-evidence.sh`, logs head with commit anchor, node version and platform. No checksum log (integrator recomputes centrally).
