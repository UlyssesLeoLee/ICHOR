/**
 * ATS-108 -- the safe kill of an engine process tree, and the stop decision.
 *
 * WHY THIS MODULE EXISTS
 * ----------------------
 * The inline kill in `cancelRun()` (server/index.mjs:1556 at dev 22d0e80)
 * was:
 *
 *   spawn('taskkill', ['/PID', pid, '/T', '/F'], { windowsHide: true });
 *
 * The returned ChildProcess was discarded and NOBODY listened for its
 * 'error' event. When taskkill cannot be found -- a stripped PATH, a
 * minimal container, a machine where the tool is unavailable -- Node emits
 * 'error' (ENOENT) on that ChildProcess, and an EventEmitter 'error' with
 * no listener THROWS: the whole Bridge died on POST /stop, the run stayed
 * `cancelling` for ever, and the engine's descendants were orphaned.
 * Reproduced on the real Bridge:
 * docs/evidence/ATS-108/01-b01-taskkill-enoent-repro.log (WBS risk B-01).
 *
 * THE RULES THIS MODULE FOLLOWS
 * ------------------------------
 *   1. EVERY spawn it makes has BOTH an 'error' and a 'close' listener,
 *      attached at spawn time. killTree NEVER rejects and NEVER leaves an
 *      unlistened 'error' event.
 *   2. A kill that cannot use the tree killer FALLS BACK to killing the
 *      direct child, and the result SAYS SO (`degraded: true` with the
 *      reason). The fallback is best effort: it covers the direct child
 *      only; descendants may survive on a machine without taskkill. That
 *      is a documented boundary (docs/55 §7), not a silent claim.
 *   3. The stop DECISION is pure (`planStop`): a terminal run is refused
 *      with zero side effects (idempotent), a run without a live job is
 *      released as interrupted, and a run already `cancelling` is
 *      reinforced WITHOUT a second event.
 *
 * Design: docs/55-ATS108-EXEC-GATE.md §2.1. The vocabulary comes from the
 * ATS-208 unified execution model (./model.mjs) -- read-only reuse.
 */
import { spawn } from 'node:child_process';
import { RUN_STATUS, isTerminalRunStatus } from './model.mjs';

/** The strategies killTree can report, in order of preference. */
export const KILL_STRATEGY = Object.freeze({
  TASKKILL: 'taskkill',
  GROUP_SIGTERM: 'group-sigterm',
  DIRECT: 'direct-kill',
  NONE: 'none',
});

/** The reason a run without a live engine is released (matches the bridge). */
export const STOP_WITHOUT_ENGINE = 'the run was stopped without a live engine';

const DEFAULT_TIMEOUT_MS = 5000;

/**
 * Creates the tree killer. Every dependency is injectable so the unit
 * tests can drive ENOENT / non-zero exit / timeout deterministically, and
 * the integration tests can kill a REAL three-level node tree.
 *
 * @param {object} [opts]
 * @param {string} [opts.platform]  defaults to process.platform
 * @param {Function} [opts.spawnFn] defaults to child_process.spawn
 * @param {Function} [opts.killFn]  defaults to process.kill (POSIX path)
 * @param {Function} [opts.log]     sink for the degraded-kill diagnostics
 * @param {number} [opts.timeoutMs] how long to wait for the tree kill
 * @returns {(child:object)=>Promise<{ok:boolean,strategy:string,degraded:boolean,reason:string}>}
 */
export function createTreeKiller({
  platform = process.platform,
  spawnFn = spawn,
  killFn = (pid, signal) => process.kill(pid, signal),
  log = () => {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  /** The best-effort fallback: the direct child only. Never throws. */
  function fallback(child, reason) {
    try {
      child.kill();
      return { ok: true, strategy: KILL_STRATEGY.DIRECT, degraded: true, reason };
    } catch (e) {
      if (e && e.code === 'ESRCH') {
        // The child is already gone: nothing left to kill.
        return { ok: true, strategy: KILL_STRATEGY.NONE, degraded: true, reason: `${reason}; child already exited` };
      }
      return { ok: false, strategy: KILL_STRATEGY.DIRECT, degraded: true, reason: `${reason}; direct kill failed: ${e?.code || e?.message || e}` };
    }
  }

  /** Windows: taskkill /T /F, with BOTH listeners attached at spawn time. */
  function killWindows(child) {
    return new Promise((resolve) => {
      let settled = false;
      let timer = null;
      let tk = null;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        if (result.degraded) log(`the engine tree kill degraded (${result.strategy}): ${result.reason}`);
        resolve(result);
      };
      const degrade = (reason) => finish(fallback(child, reason));
      try {
        tk = spawnFn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
      } catch (e) {
        // A synchronous spawn failure is the same fact as an 'error' event.
        degrade(`taskkill-unavailable:${e?.code || e?.message || e}`);
        return;
      }
      // B-01's root fix: the 'error' event is LISTENED FOR, always.
      tk.on('error', (e) => degrade(`taskkill-unavailable:${e?.code || e?.message || e}`));
      tk.on('close', (code) => {
        if (code === 0) finish({ ok: true, strategy: KILL_STRATEGY.TASKKILL, degraded: false, reason: '' });
        else degrade(`taskkill-exit-${code}`);
      });
      timer = setTimeout(() => {
        // The tree killer itself hung: stop waiting, kill what we can, and
        // do not leave the hung taskkill behind when it can be killed.
        try { tk.kill(); } catch { /* already gone */ }
        degrade('taskkill-timeout');
      }, timeoutMs);
      // NOT unref'd on purpose: the kill wait is bounded (timeoutMs) and
      // must keep the loop alive until it settles -- an unref'd timer let
      // the process exit with the kill promise still pending.
    });
  }

  /** POSIX: the process group first, the direct child as fallback, SIGKILL escalation. */
  async function killPosix(child) {
    const alive = () => {
      try { killFn(child.pid, 0); return true; } catch (e) { return e?.code === 'EPERM'; }
    };
    const waitForExit = () => new Promise((resolve) => {
      if (typeof child.once !== 'function') { resolve(false); return; }
      let done = false;
      const timer = setTimeout(() => { if (!done) { done = true; resolve(false); } }, timeoutMs);
      child.once('close', () => { if (!done) { done = true; clearTimeout(timer); resolve(true); } });
    });
    let strategy = KILL_STRATEGY.GROUP_SIGTERM;
    let reason = '';
    try {
      killFn(-child.pid, 'SIGTERM');
    } catch (e) {
      if (e?.code === 'ESRCH') {
        return { ok: true, strategy: KILL_STRATEGY.NONE, degraded: false, reason: 'already-exited' };
      }
      // No process group (the child was not detached): the direct child.
      strategy = KILL_STRATEGY.DIRECT;
      reason = `group-kill-unavailable:${e?.code || e?.message || e}`;
      try { child.kill('SIGTERM'); } catch (k) {
        if (k?.code === 'ESRCH') return { ok: true, strategy: KILL_STRATEGY.NONE, degraded: false, reason: 'already-exited' };
        return { ok: false, strategy, degraded: true, reason: `${reason}; direct kill failed: ${k?.code || k?.message || k}` };
      }
    }
    if (await waitForExit()) {
      return { ok: true, strategy, degraded: strategy !== KILL_STRATEGY.GROUP_SIGTERM, reason };
    }
    if (!alive()) {
      return { ok: true, strategy, degraded: strategy !== KILL_STRATEGY.GROUP_SIGTERM, reason };
    }
    // Escalation: SIGTERM was not enough within the window.
    try { killFn(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } }
    await waitForExit();
    const still = alive();
    return {
      ok: !still,
      strategy,
      degraded: true,
      reason: `${reason ? reason + '; ' : ''}sigterm-timeout-sigkill-escalated${still ? '; child still alive' : ''}`,
    };
  }

  return function killTree(child) {
    if (!child || !Number.isInteger(child.pid) || child.pid <= 0) {
      return Promise.resolve({ ok: false, strategy: KILL_STRATEGY.NONE, degraded: false, reason: 'no-child' });
    }
    return platform === 'win32' ? killWindows(child) : killPosix(child);
  };
}

/**
 * The STOP decision of a run -- pure, no side effects.
 *
 *   refuse    the run is TERMINAL: stopping it again is refused with the
 *             existing RUN_NOT_ACTIVE contract and changes NOTHING
 *             (idempotent terminal operation).
 *   release   no live job, but the run is in flight (queued/running/
 *             cancelling -- e.g. the Bridge that owned it died): the run
 *             is interrupted and released, so the project lock frees.
 *   cancel    a live job and the run is queued/running: write the
 *             cancelling event, then kill the tree.
 *   reinforce a live job and the run is ALREADY cancelling: kill again to
 *             be sure, but write NO second event (the state machine
 *             forbids it and a duplicate would corrupt the stream).
 *   noop      a status the model does not know: do not guess.
 *
 * @param {object} run the run record (only `status` is read)
 * @param {{hasJob:boolean}} ctx whether a live engine job is registered
 */
export function planStop(run, { hasJob } = {}) {
  const status = run?.status;
  if (isTerminalRunStatus(status)) return { action: 'refuse', code: 'RUN_NOT_ACTIVE' };
  if (!hasJob) {
    if ([RUN_STATUS.QUEUED, RUN_STATUS.RUNNING, RUN_STATUS.CANCELLING].includes(status)) {
      return { action: 'release', reason: STOP_WITHOUT_ENGINE };
    }
    return { action: 'noop' };
  }
  if (status === RUN_STATUS.CANCELLING) return { action: 'reinforce' };
  if (status === RUN_STATUS.QUEUED || status === RUN_STATUS.RUNNING) return { action: 'cancel' };
  return { action: 'noop' };
}