# Test Design: `tools/ats108-probes/wiring-verify.mjs`

Source: `tools/ats108-probes/wiring-verify.mjs`

Source-SHA256: `4b1eee7a3a09e2c7c0ee2f48a58d75c28038e910c0ab755343ad065bc1df8a9b`

## Test Strategy

M5 of the docs/55 §6 mutation plan: the wiring instructions given to the H-lane integrator (docs/55 §5) are themselves verified on a full-tree COPY of the product inside `.ats108-scratch/` (never the live `server/index.mjs`, which is H-lane exclusive). `mirrorServer` uses `fs.cpSync` recursive (junctions proved pathologically slow under the sandbox) and also copies `apps/studio/public` because `server/ai/triage.mjs` imports `../../apps/studio/public/quality.mjs`. `applyWiring` applies the §5 patches with CRLF-normalised anchors (autocrlf=true).

The probe is checked by its own negative control: the UNWIRED copy must still reproduce B-01. A wiring patch that "fixes" a copy which was never broken would prove nothing.

| Check | Copy | Probe | Expected |
| --- | --- | --- | --- |
| M5-1 | wired | `probe-b01-taskkill-enoent.mjs --expect-survive` | GREEN: Bridge alive + run cancelled + (no orphans OR degraded fallback honestly reported; detached grandchildren may survive the direct-child fallback — docs/55 §7.4, counted) |
| M5-2 | unwired | same probe, expect-defect | RED: ENOENT crash reproduced — the copy environment is faithful |
| M5-3 | wired | `probe-stop-no-orphans.mjs` | GREEN: whole tree dead, cancelled, replay agrees |
| M5-4 | wired | `probe-b03-cancelling-recovery.mjs` (C1 x3) | GREEN: interrupted, history byte-intact, 3/3 |

## Boundary & Failure Cases

Scratch copies live only under `.ats108-scratch/` in the worktree (never /tmp, never the main repo). Cleanup tolerates sandbox safe-delete interception; a final sweep removes leftovers. The harness sets `ATS_LOCK_VERIFY_MS` high because the machine's PowerShell start-time probe can block the Bridge event loop for 10s under load (environment evasion, recorded in docs/55 §1.4/§7).

## Regression Scope

Companion probes (`probe-b01-taskkill-enoent.mjs`, `probe-b03-cancelling-recovery.mjs`, `probe-stop-no-orphans.mjs`) are discriminated by `tests/ats108-mutation.test.mjs` M1–M4 (module-level red/green pairs) and by M5-2 here (product-level red on the unwired copy).