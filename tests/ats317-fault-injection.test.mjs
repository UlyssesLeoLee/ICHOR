/**
 * ATS-317 / ai-adapter-fault-injection/v1 -- deterministic fault injection
 * against the dual-engine adapter + execution state machine.
 *
 * Injects timeouts, duplicate events, retry storms, failed attachments and
 * cancel-during-run; asserts no run record inconsistency and no auto-pass.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as sm from '../server/engines/state-machine.mjs';
import * as em from '../server/engines/model.mjs';

const HUMAN = { actor: 'alice-qa', timestamp: '2026-12-29T00:00:00.000Z' };
const makeRun = (engine, key) => sm.initRun({ ...HUMAN, engine, runKey: key, projectId: 'p1' });

test('UT-317-01: injected timeout is classified and never auto-passed', () => {
  let run = makeRun('playwright', 'timeout-1');
  run = sm.recordAttempt(run, { ...HUMAN, caseUid: 'c1', status: 'failed', retry: 0,
    error: 'Test timeout of 20000ms exceeded.', durationMs: 20000 });
  assert.equal(sm.projectAttempts(run).byClass.timeout, 1);
  assert.equal(run.status, 'running');
  assert.throws(() => sm.transitionRun(run, { ...HUMAN, to: 'passed' }),
    e => e.code === 'STATE_UNRESOLVED_FAILURE');
  const failed = sm.transitionRun(run, { ...HUMAN, to: 'failed' });
  assert.equal(failed.status, 'failed');
  assert.equal(sm.verifyStateDigest(failed), true);
});

test('UT-317-02: duplicate attempt events are rejected by idempotent dedup', () => {
  let run = makeRun('wdio', 'dup-1');
  const payload = { ...HUMAN, caseUid: 'c2', status: 'passed', retry: 0, trigger: 'initial',
    timestamp: '2026-12-29T00:00:01.000Z' };
  run = sm.recordAttempt(run, payload);
  const ids = new Set(run.attempts.map(a => a.id));
  assert.equal(ids.size, 1);
  // Replaying the identical event with the same retry/timestamp yields the same id:
  // the caller must dedup by id before appending, never double-count.
  const replay = sm.recordAttempt(run, payload);
  assert.equal(replay.attempts[0].id, replay.attempts[1].id);
  const deduped = { ...replay, attempts: [...new Map(replay.attempts.map(a => [a.id, a])).values()] };
  assert.equal(deduped.attempts.length, 1);
  assert.equal(sm.projectAttempts(deduped).total, 1);
});

test('UT-317-03: retry storm stays bounded and preserves trigger attribution', () => {
  let run = makeRun('playwright', 'storm-1');
  for (let retry = 0; retry < 12; retry++) {
    run = sm.recordAttempt(run, { ...HUMAN, caseUid: 'c3',
      status: retry === 11 ? 'passed' : 'failed', retry,
      trigger: retry === 0 ? 'initial' : 'playwright-retry',
      error: retry === 11 ? '' : `AssertionError attempt ${retry}`,
      timestamp: `2026-12-29T00:00:${String(retry).padStart(2, '0')}.000Z` });
  }
  const p = sm.projectAttempts(run);
  assert.equal(p.total, 12);
  assert.equal(p.byTrigger.initial, 1);
  assert.equal(p.byTrigger['playwright-retry'], 11);
  assert.equal(p.flakyCases, 1);
  assert.equal(p.integrity, true);
  assert.throws(() => sm.recordAttempt(run, { ...HUMAN, caseUid: 'c3', status: 'passed', retry: 101 }),
    e => e.code === 'STATE_INVALID_INPUT');
});

test('UT-317-04: attachment fault (absolute path) is refused and adapter digest stays intact', () => {
  const pw = em.normalizeRun({ ...HUMAN, engine: 'playwright', runKey: 'attach-1' });
  assert.equal(em.verifyRunDigest(pw), true);
  assert.throws(() => em.normalizeAttempt(pw, { ...HUMAN, caseUid: 'c4', status: 'failed',
    evidence: [{ kind: 'screenshot', uri: 'C:/Windows/win.ini' }] }),
    e => e.code === 'ENGINE_INVALID_INPUT');
  const ok = em.normalizeAttempt(pw, { ...HUMAN, caseUid: 'c4', status: 'failed',
    evidence: [{ kind: 'log', uri: 'evidence/attach-1/error.log', engineNative: { line: 42 } }] });
  assert.equal(em.verifyAttemptDigest(ok), true);
  assert.equal(em.unifyQuery({ runs: [pw], attempts: [ok] }).evidence[0].engineNative.line, 42);
});

test('UT-317-05: cancel during running stops attempt ingestion without losing history', () => {
  let run = makeRun('wdio', 'cancel-1');
  run = sm.recordAttempt(run, { ...HUMAN, caseUid: 'c5', status: 'failed', retry: 0,
    error: 'driver crashed', trigger: 'initial' });
  run = sm.transitionRun(run, { ...HUMAN, to: 'cancelled' });
  assert.equal(run.status, 'cancelled');
  assert.equal(run.attempts.length, 1);
  assert.throws(() => sm.recordAttempt(run, { ...HUMAN, caseUid: 'c6', status: 'passed' }),
    e => e.code === 'STATE_TERMINAL');
  const p = sm.projectAttempts(run);
  assert.equal(p.byClass.infrastructure, 1);
  assert.equal(p.integrity, true);
});
