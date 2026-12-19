/**
 * ATS-108 -- the startup recovery of runs whose Bridge died.
 *
 * WHY THIS MODULE EXISTS
 * ----------------------
 * WBS risk B-03: the startup recovery set used to omit `cancelling`, so a
 * run whose Bridge died mid-cancel stayed `cancelling` for ever and held
 * the project's run lock (POST /stop could not release it: no job). The
 * inline recovery in server/index.mjs was fixed by 509dd12 BEFORE this
 * task (measured: probe C1 recovers 3/3 on dev 22d0e80,
 * docs/evidence/ATS-108/02-b03-cancelling-recovery-current.log). This
 * module formalizes that decision so the regression and the mutation
 * negative control have ONE stable, testable anchor: RECOVERY_SET below
 * explicitly includes `cancelling`, and removing it MUST turn the
 * recovery tests red (docs/55 §6 M1).
 *
 * THE RULES (the bridge's own, moved here verbatim in behavior)
 * --------------------------------------------------------------
 *   1. THE LOG IS THE RECORD. When the replay of the run's events already
 *      names a TERMINAL status, that status is ADOPTED and NOTHING is
 *      appended -- a stream that says `run.finished` and then
 *      `run.interrupted` describes a run that never existed.
 *   2. A run still in flight (queued / running / CANCELLING) is marked
 *      `interrupted`, and the event that says so is written BEFORE the
 *      status changes (the state machine allows run.interrupted from the
 *      status the run is LEAVING).
 *   3. TERMINAL OPERATIONS ARE IDEMPOTENT. A second recovery pass over
 *      the same store performs ZERO writes: every run is either already
 *      consistent with its log or already terminal.
 *   4. A run adopted into a terminal status may have died before its
 *      results were collected: they are collected now, and a failed
 *      collection is recorded as `reportWarning` -- never a crash.
 *
 * Design: docs/55-ATS108-EXEC-GATE.md §2.2. Vocabulary: ./model.mjs.
 */
import { RUN_STATUS, isTerminalRunStatus, replayEvents, EVENT_TYPE } from './model.mjs';

/**
 * The statuses a startup recovery acts on. `cancelling` is IN the set
 * (B-03): a run whose Bridge died while the engine was being terminated
 * is exactly as interrupted as one whose engine was still running.
 *
 * The set equals the NON-TERMINAL statuses of the model; the UT asserts
 * that equality against the model so the two cannot drift apart.
 */
export const RECOVERY_SET = Object.freeze([
  RUN_STATUS.QUEUED,
  RUN_STATUS.RUNNING,
  RUN_STATUS.CANCELLING,
]);

/** True when the status is one the startup recovery acts on. */
export function isRecoverableStatus(status) {
  return RECOVERY_SET.includes(status);
}

/** The reason recorded on a run the restart interrupted. */
export const RESTART_REASON = 'Server restarted while run was active';

/**
 * The recovery DECISION for one run -- pure, no side effects.
 *
 * @param {object} run the run record (status, events, summary are read)
 * @param {object} logged the replay of the run's events (replayEvents)
 * @returns {{action:'adopt',status:string}|{action:'interrupt'}|{action:'none'}}
 */
export function planRunRecovery(run, logged) {
  const replayed = logged ?? replayEvents(run?.events ?? []);
  if (replayed.status !== null && isTerminalRunStatus(replayed.status)) {
    // The log already names a terminal status. Adopt it when the record
    // disagrees; when they agree there is NOTHING to do (idempotent).
    if (run?.status === replayed.status) return { action: 'none' };
    return { action: 'adopt', status: replayed.status };
  }
  if (isRecoverableStatus(run?.status)) return { action: 'interrupt' };
  return { action: 'none' };
}

/**
 * Applies the recovery to every run of a store.
 *
 * The dependencies are injected so the bridge wires its own writeEvent /
 * now / collectRunResults, and the tests can count every write. The
 * return value names what happened; `problems` carries the degradations
 * (a refused event, a failed result collection) instead of throwing.
 *
 * @param {object[]} runs the run records (mutated in place, like the bridge)
 * @param {object} deps
 * @param {Function} deps.writeEvent (run, type, data) => event|null
 * @param {Function} deps.now () => ISO timestamp
 * @param {Function} [deps.collectResults] (run) => void
 * @param {Function} [deps.replay] defaults to the model's replayEvents
 * @param {string} [deps.reason] the interruption reason
 * @returns {{recovered:{id:string,action:string,status:string}[],problems:string[]}}
 */
export function recoverRuns(runs, {
  writeEvent,
  now,
  collectResults = null,
  replay = replayEvents,
  reason = RESTART_REASON,
} = {}) {
  if (typeof writeEvent !== 'function' || typeof now !== 'function') {
    throw new TypeError('recoverRuns requires writeEvent and now');
  }
  const recovered = [];
  const problems = [];
  for (const run of Array.isArray(runs) ? runs : []) {
    if (!run || typeof run !== 'object') continue;
    const logged = replay(run.events ?? []);
    const plan = planRunRecovery(run, logged);
    if (plan.action === 'none') continue;
    if (plan.action === 'adopt') {
      run.status = plan.status;
      run.finishedAt = run.finishedAt || now();
      if (plan.status === RUN_STATUS.INTERRUPTED && !run.error) run.error = reason;
      if (!run.summary && collectResults) {
        try { collectResults(run); } catch (e) {
          run.reportWarning = `the results of the recovered run could not be collected (${e.message})`;
          problems.push(`run ${run.id}: ${run.reportWarning}`);
        }
      }
      recovered.push({ id: run.id, action: 'adopt', status: plan.status });
      continue;
    }
    // interrupt: the event is written BEFORE the status changes.
    const ev = writeEvent(run, EVENT_TYPE.INTERRUPTED, { reason });
    if (!ev) problems.push(`run ${run.id}: the interrupted event was refused from the status ${run.status}`);
    run.status = RUN_STATUS.INTERRUPTED;
    run.finishedAt = now();
    run.error = reason;
    recovered.push({ id: run.id, action: 'interrupt', status: RUN_STATUS.INTERRUPTED });
  }
  return { recovered, problems };
}