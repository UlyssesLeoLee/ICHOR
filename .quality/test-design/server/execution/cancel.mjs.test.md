# Test Design: `server/execution/cancel.mjs`

Source: `server/execution/cancel.mjs`

Source-SHA256: `e58141794bdfcd8b59f11ce34c11c2d0b944bd962ff50325aafd9f6964366b08`

## Test Strategy

`node:test` unit tests in `tests/ats108-cancel.test.mjs` inject a fake `spawnFn`/`killFn` and a fake child into `createTreeKiller`, so every failure branch of the Windows `taskkill` path (error event, non-zero exit, hang, synchronous throw) is exercised deterministically without a real process. `planStop` is a pure decision function tested over the full status x job matrix. Real-process integration lives in `tests/ats108-tree-it.test.mjs` (three-level detached node tree, win32-only) and `tests/ats108-bridge-it.test.mjs` (real Bridge, isolated `ATS_DATA_DIR` + `freePort`).

## Test Cases

| Case ID | Input / Setup | Expected Outcome | Test Location |
| --- | --- | --- | --- |
| UT-108-C01 | fake spawn emits `error` ENOENT (B-01 shape) | no throw; fallback direct kill; `degraded:true`, reason recorded | `tests/ats108-cancel.test.mjs` |
| UT-108-C02 | taskkill exit 0 | `strategy:'taskkill'`, no fallback kill | `tests/ats108-cancel.test.mjs` |
| UT-108-C03 | taskkill exit 1 | fallback direct kill, `degraded:true` with exit reason | `tests/ats108-cancel.test.mjs` |
| UT-108-C04 | taskkill never closes (hang) | bounded timeout, fallback, no unlistened child | `tests/ats108-cancel.test.mjs` |
| UT-108-C05 | spawn throws synchronously | same fact as error event: fallback, no crash | `tests/ats108-cancel.test.mjs` |
| UT-108-C06 | fallback kill throws ESRCH / EPERM | ESRCH => ok (already gone); EPERM => honest failure | `tests/ats108-cancel.test.mjs` |
| UT-108-C07 | no child / invalid pid | refused, nothing spawned or killed | `tests/ats108-cancel.test.mjs` |
| UT-108-C08 | POSIX platform, child with pid | negative pid (process group) gets SIGTERM first | `tests/ats108-cancel.test.mjs` |
| UT-108-C09 | POSIX group kill ESRCH | falls back to direct child; ESRCH on child means already gone | `tests/ats108-cancel.test.mjs` |
| UT-108-C10 | POSIX SIGTERM times out | escalates to SIGKILL and reports the escalation | `tests/ats108-cancel.test.mjs` |
| UT-108-C11 | `planStop` on every TERMINAL_RUN_STATUS | `refuse` (RUN_NOT_ACTIVE), zero side effects (idempotence) | `tests/ats108-cancel.test.mjs` |
| UT-108-C12 | `planStop` queued/running/cancelling without job | `release` | `tests/ats108-cancel.test.mjs` |
| UT-108-C13 | `planStop` running with job vs cancelling with job | `cancel` vs `reinforce` (no second cancelling event) | `tests/ats108-cancel.test.mjs` |
| IT-108-T01 | real detached parent->child->grandchild tree, killTree | all three pids dead, `ok:true` | `tests/ats108-tree-it.test.mjs` |
| IT-108-T02 | real spawn with PATH stripped of system dirs (real ENOENT) | no crash; degraded fallback reported | `tests/ats108-tree-it.test.mjs` |
| IT-108-T03 | negative control: kill ONLY the direct child | grandchild survives — the harness discriminates orphans | `tests/ats108-tree-it.test.mjs` |

## Boundary & Failure Cases

The bounded-wait timers are NOT unref'd (a pending kill must keep the event loop alive; unref caused premature test-loop exit during development). The degraded fallback covers the direct child only — detached grandchildren can survive when `taskkill` is absent; this is a documented boundary (docs/55 §7.4), counted honestly by the probes, never hidden.

## Regression Scope

B-01 (WBS risk column): `tests/ats108-mutation.test.mjs` M2 removes the error listener from a worktree copy and the ENOENT crash must come back (red), while the original stays green. M3 mutates `planStop` terminal handling to cancel-instead-of-refuse and idempotence must break. CI gate: `tools/ci_build_gate.mjs` `execgate` step, mirrored in `.github/workflows/ats-102-build.yml` (parity checked by `--check-parity`).