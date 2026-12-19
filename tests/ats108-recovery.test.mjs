/**
 * ATS-108 UT -- the startup recovery decision (recovery.mjs).
 *
 * The B-03 regression anchor: RECOVERY_SET includes `cancelling`, and a
 * run left in cancelling by a dead Bridge is recovered to interrupted.
 * The idempotence anchor: a second recovery pass writes NOTHING.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RECOVERY_SET, isRecoverableStatus, planRunRecovery, recoverRuns, RESTART_REASON,
} from '../server/execution/recovery.mjs';
import {
  RUN_STATUS, TERMINAL_RUN_STATUS, isTerminalRunStatus, replayEvents, EVENT_TYPE,
} from '../server/execution/model.mjs';

const NOW = '2026-12-19T00:00:00.000Z';
const now = () => NOW;

/** A fake writeEvent that records the status the run was in WHEN called. */
function recorder() {
  const calls = [];
  const writeEvent = (run, type, data) => {
    calls.push({ id: run.id, type, data, statusAtCall: run.status });
    const seq = (run.eventSeq || 0) + 1;
    const ev = { seq, at: NOW, type, data };
    run.eventSeq = seq;
    run.events = [...(run.events ?? []), ev];
    return ev;
  };
  return { calls, writeEvent };
}

function ev(seq, type, data = {}) { return { seq, at: NOW, type, data }; }

test('UT-108-R01: RECOVERY_SET is exactly the non-terminal statuses of the model (B-03)', () => {
  const nonTerminal = Object.values(RUN_STATUS).filter((s) => !isTerminalRunStatus(s));
  assert.deepEqual([...RECOVERY_SET].sort(), nonTerminal.sort());
  assert.ok(RECOVERY_SET.includes('cancelling'), 'cancelling MUST be recoverable (B-03)');
  assert.ok(isRecoverableStatus('cancelling'));
  assert.ok(!isRecoverableStatus('interrupted'));
});

test('UT-108-R02: a cancelling run with a non-terminal log is interrupted', () => {
  const run = { id: 'run_x', status: 'cancelling', events: [ev(1, EVENT_TYPE.QUEUED), ev(2, EVENT_TYPE.STARTED), ev(3, EVENT_TYPE.CANCELLING)] };
  assert.deepEqual(planRunRecovery(run, replayEvents(run.events)), { action: 'interrupt' });
});

test('UT-108-R03: the log is the record -- a terminal log is ADOPTED, nothing appended', () => {
  const run = { id: 'run_x', status: 'running', events: [ev(1, EVENT_TYPE.QUEUED), ev(2, EVENT_TYPE.STARTED), ev(3, EVENT_TYPE.FINISHED, { status: 'passed' })] };
  const plan = planRunRecovery(run, replayEvents(run.events));
  assert.deepEqual(plan, { action: 'adopt', status: 'passed' });
  const { calls, writeEvent } = recorder();
  const report = recoverRuns([run], { writeEvent, now });
  assert.equal(report.recovered[0].action, 'adopt');
  assert.equal(run.status, 'passed');
  assert.equal(calls.length, 0, 'NO event is appended after a terminal event');
  assert.equal(run.events.length, 3);
  assert.equal(run.finishedAt, NOW);
});

test('UT-108-R04: interrupt writes the event BEFORE the status changes', () => {
  const run = { id: 'run_x', status: 'cancelling', events: [ev(1, EVENT_TYPE.QUEUED), ev(2, EVENT_TYPE.STARTED), ev(3, EVENT_TYPE.CANCELLING)], eventSeq: 3 };
  const { calls, writeEvent } = recorder();
  recoverRuns([run], { writeEvent, now });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].type, EVENT_TYPE.INTERRUPTED);
  assert.equal(calls[0].statusAtCall, 'cancelling', 'the event names the status the run is LEAVING');
  assert.equal(run.status, 'interrupted');
  assert.equal(run.error, RESTART_REASON);
  assert.equal(run.finishedAt, NOW);
  const replay = replayEvents(run.events);
  assert.equal(replay.status, 'interrupted');
  assert.equal(replay.valid, true);
});

test('UT-108-R05: repeated recovery is IDEMPOTENT -- the second pass writes nothing', () => {
  const runs = [
    { id: 'run_a', status: 'cancelling', events: [ev(1, EVENT_TYPE.QUEUED), ev(2, EVENT_TYPE.CANCELLING)], eventSeq: 2 },
    { id: 'run_b', status: 'running', events: [ev(1, EVENT_TYPE.QUEUED), ev(2, EVENT_TYPE.STARTED)], eventSeq: 2 },
    { id: 'run_c', status: 'passed', events: [ev(1, EVENT_TYPE.QUEUED), ev(2, EVENT_TYPE.STARTED), ev(3, EVENT_TYPE.FINISHED, { status: 'passed' })], eventSeq: 3, summary: { total: 1 } },
  ];
  const { calls, writeEvent } = recorder();
  const first = recoverRuns(runs, { writeEvent, now });
  assert.equal(first.recovered.length, 2);
  const snapshot = JSON.stringify(runs);
  const callsAfterFirst = calls.length;
  const second = recoverRuns(runs, { writeEvent, now });
  assert.deepEqual(second.recovered, []);
  assert.equal(calls.length, callsAfterFirst, 'no new events on the second pass');
  assert.equal(JSON.stringify(runs), snapshot, 'the store is byte-identical after the second pass');
  const third = recoverRuns(runs, { writeEvent, now });
  assert.deepEqual(third.recovered, []);
});

test('UT-108-R06: an adopted interrupted run gets the reason; a missing summary is collected', () => {
  const collected = [];
  const run = { id: 'run_x', status: 'running', events: [ev(1, EVENT_TYPE.QUEUED), ev(2, EVENT_TYPE.INTERRUPTED)], summary: null };
  const { writeEvent } = recorder();
  recoverRuns([run], { writeEvent, now, collectResults: (r) => { collected.push(r.id); r.summary = { total: 0 }; } });
  assert.equal(run.status, 'interrupted');
  assert.equal(run.error, RESTART_REASON);
  assert.deepEqual(collected, ['run_x']);
  assert.ok(!run.reportWarning);
});

test('UT-108-R07: a failed result collection degrades to reportWarning, never a crash', () => {
  const run = { id: 'run_x', status: 'running', events: [ev(1, EVENT_TYPE.QUEUED), ev(2, EVENT_TYPE.STARTED), ev(3, EVENT_TYPE.FINISHED, { status: 'failed' })], summary: null };
  const { writeEvent } = recorder();
  const report = recoverRuns([run], { writeEvent, now, collectResults: () => { throw new Error('report gone'); } });
  assert.equal(run.status, 'failed');
  assert.match(run.reportWarning, /could not be collected/);
  assert.equal(report.problems.length, 1);
});

test('UT-108-R08: a refused interrupted event is reported, the run still reaches a terminal state', () => {
  const run = { id: 'run_x', status: 'running', events: [] };
  const report = recoverRuns([run], { writeEvent: () => null, now });
  assert.equal(run.status, 'interrupted');
  assert.equal(report.problems.length, 1);
  assert.match(report.problems[0], /refused/);
});

test('UT-108-R09: terminal runs and unknown statuses are left untouched', () => {
  const runs = Object.values(RUN_STATUS)
    .filter((s) => TERMINAL_RUN_STATUS.has(s))
    .map((s, i) => ({ id: `run_${i}`, status: s, events: [] }));
  runs.push({ id: 'run_unknown', status: 'mystery', events: [] });
  const { calls, writeEvent } = recorder();
  const report = recoverRuns(runs, { writeEvent, now });
  assert.deepEqual(report.recovered, []);
  assert.equal(calls.length, 0);
});

test('UT-108-R10: an empty log does not invent a status; queued/running still recover', () => {
  assert.deepEqual(planRunRecovery({ status: 'queued', events: [] }, replayEvents([])), { action: 'interrupt' });
  assert.deepEqual(planRunRecovery({ status: 'running', events: [] }, replayEvents([])), { action: 'interrupt' });
  assert.deepEqual(planRunRecovery({ status: 'passed', events: [] }, replayEvents([])), { action: 'none' });
});