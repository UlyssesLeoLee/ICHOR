# Technical Design: `server/execution/cancel.mjs`

Source: `server/execution/cancel.mjs` (new in ATS-108; design commit precedes implementation)

## Responsibility

The safe kill of an engine process tree and the stop decision of a run, as
designed in `docs/55-ATS108-EXEC-GATE.md` §2.1. It exists because the inline
`spawn('taskkill')` in `cancelRun()` (server/index.mjs:1556 at dev 22d0e80)
listens for NO 'error' event: when taskkill is unavailable the ENOENT becomes
an unhandled 'error' event and the whole Bridge crashes (WBS risk B-01,
reproduced in docs/evidence/ATS-108/01-b01-taskkill-enoent-repro.log).

## Dependencies

- Upstream: `node:child_process` (`spawn`, injectable), `./model.mjs`
  (`RUN_STATUS`, `isTerminalRunStatus`, `EVENT_TYPE` — read-only reuse).
- Downstream: `server/index.mjs` via the integrator wiring
  (docs/55 §5.3), `tests/ats108-cancel.test.mjs`,
  `tests/ats108-tree-it.test.mjs`, `tests/ats108-mutation.test.mjs`.

## Public Contract

### `createTreeKiller({ platform, spawnFn, killFn, log, timeoutMs }) → killTree(child)`

`killTree(child)` resolves to `{ ok, strategy, degraded, reason }` and NEVER
rejects and NEVER leaves an unlistened 'error' event:

- Windows: `taskkill /PID <pid> /T /F` with BOTH 'error' and 'close'
  listeners attached at spawn time. ENOENT / non-zero exit / timeout fall
  back to `child.kill()` (direct child only) and report `degraded:true`.
- POSIX: SIGTERM to the process group (`killFn(-pid)`), direct-child
  fallback, SIGKILL escalation after `timeoutMs`.
- An already-dead child is `ok:true, strategy:'none'`.

### `planStop(run, { hasJob })`

Pure decision: terminal → `{action:'refuse', code:'RUN_NOT_ACTIVE'}` (zero
side effects, idempotent); no job + in-flight → `release` (interrupted);
job + queued/running → `cancel`; job + cancelling → `reinforce` (no second
event); unknown → `noop`.