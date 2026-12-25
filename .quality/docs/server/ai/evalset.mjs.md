# Technical Design: `server/ai/evalset.mjs`

Source: `server/ai/evalset.mjs`

Source-SHA256: `0c74e2524b0ef2a10ca366098ccc965d356da1e9db12dd38217fb6eaa7c3f99f`

## Responsibility

ATS-412: a fixed, recomputable AI evaluation set covering three categories — false positives, leakage and regression. The module ships frozen JSON fixtures (`EVAL_FIXTURES`), a deterministic runner (`createEvalSet().run()`), a subjects-independent per-case reconciler (`reconcileReport()`), a contract description and framework-agnostic handlers for the integrator to mount. It does not touch `server/index.mjs`.

The stance (docs/65): fixtures are pure data with `now=0` injected; only local deterministic subjects are used; canary secrets prove "does not enter output/log"; a verdict can only be derived from `deepEqual(fixture.expect, observed)`, and reconciliation re-derives that independently so weakening an assertion is detected.

## Dependencies

- Upstream: `node:crypto`, `node:fs`, `node:os`, `node:path`; `server/ai/triage.mjs` (`classifyFailure`), `server/ai/diagnosis.mjs` (`refuseExpectedWrite`), `server/ai/errors.mjs` (`redactSecret`), `server/ai/budget.mjs` (`createBudgetLedger`), `server/ai/planner.mjs` (`createPlanner`, `digestOfTestIntent`), `server/ai/generator.mjs` (`createGenerator`).
- Downstream: `tests/ats412-*.test.mjs`, `tools/ats412-probes/probe-evalset-boundary.mjs`, `docs/evidence/ATS-412/`, and the integrator's `server/index.mjs` route wiring.

## Public Contract

- `EVALSET_CONTRACT_VERSION = 'ai-evalset/v1'`, `REPORT_CONTRACT_VERSION = 'ai-evalset/report-v1'`, `EVAL_CATEGORIES` (closed set of 3), `CANARY_SECRET`.
- `canonicalJson(value)` — recursively key-sorted JSON; the basis of all digests and equality.
- `EVAL_FIXTURES` — 9 frozen fixtures: FP-01/02/03 (false-positive), LK-01/02/03 (leakage), RG-01/02/03 (regression). Each has `{id, category, title, probe, input, expect, assertion}`.
- `EVAL_FIXTURE_SCHEMA = 'ai-evalset/fixture/v1'` (top-level marker only, excluded from digests); `digestOfFixture(f)` (7 fields: id,category,title,probe,input,expect,assertion) and `digestOfFixtureSet()` (sha256 of canonicalJson over all fixtures sorted by id) — both 64-hex, order-independent.
- `createEvalSet({ subjects? })` → `{ run(), reconcile(report), contract }` (`run()` takes no arguments and always runs the frozen 9 fixtures). `subjects` defaults to the real local modules; injected subjects enable negative controls and integrator-owned providers. `run()` returns `{contract, fixtureSetDigest, cases, summary, allPass}`; every case carries `fixtureId`, `fixtureDigest`, `expected`, `observed`, `verdict`, `reason`, `assertion`. Budget temp dir is created under `os.tmpdir()` and removed in `finally`.
- `reconcileReport(report)` → `{ok, checks, failedChecks, fixtureSetDigest}`. Recomputes the fixture-set digest, each fixture digest, expected equality, verdict consistency, summary and `allPass` — with no subjects and no I/O.
- `defaultSubjects()`, `describeEvalSet()`, `createEvalSetHandlers({ evalSet? })` → `handle({method, pathname, body}) → {status, body}|null` for `GET /api/ai/evalset/contract`, `GET /api/ai/evalset/fixtures` (metadata id/category/title/probe/assertion/digest + top-level fixtureSchema, no `input`), `GET /api/ai/evalset/report`, `POST /api/ai/evalset/reconcile`.

### Invariants

- `verdict === 'pass'` iff `deepEqual(expected, observed)`; no exemption. `reconcileReport` refuses a tampered verdict, expected, digest, missing case or summary.
- No canary appears in a clean report, the contract description, or the `GET /fixtures` metadata; the raw `input` is never exported over HTTP.
- No `fetch`, no `node:net`/`node:child_process` import, no port literal in the module or the design doc.

## Change Notes

Initial delivery. The nine fixtures pin deterministic observations from the existing ATS-403/404/410/411/414 modules; the nine injected-defect negative controls in `tests/ats412-evalset-mutation.test.mjs` each turn exactly one case red while the clean tree stays green.
