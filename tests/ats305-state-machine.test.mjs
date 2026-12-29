/**
 * ATS-305 / ai-execution-state/v1 -- pure core unit tests: distinct retry
 * semantics, failure classification, cancel/interrupt state machine, replayable
 * digests and human-only negative controls.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../server/engines/state-machine.mjs';

const HUMAN = { actor: 'alice-qa', timestamp: '2026-12-29T00:00:00.000Z' };

test('UT-305-01: contract vocabulary and deterministic digest', () => {
  const c = m.describeStateMachine();
  assert.equal(c.contract, 'ai-execution-state/v1');
  assert.deepEqual([...c.triggers], ['initial', 'playwright-retry', 'wdio-retry', 'manual-rerun']);
  assert.ok(c.failureClasses.includes('infrastructure'));
  const r = m.initRun({ ...HUMAN, engine: 'playwright', runKey: 'r1', projectId: 'p1' });
  assert.equal(r.status, 'queued');
  assert.equal(m.verifyStateDigest(r), true);
  assert.equal(m.verifyStateDigest({ ...r, status: 'failed' }), false);
});

test('UT-305-02: Playwright retry, WDIO retry and manual rerun keep independent semantics', () => {
  let pw = m.initRun({ ...HUMAN, engine: 'playwright', runKey: 'pw-1' });
  pw = m.recordAttempt(pw, { ...HUMAN, caseUid: 'c1', status: 'failed', retry: 0,
    error: 'expect(locator).toHaveText timed out', trigger: 'initial' });
  pw = m.recordAttempt(pw, { ...HUMAN, caseUid: 'c1', status: 'passed', retry: 1,
    trigger: 'playwright-retry' });
  assert.throws(() => m.recordAttempt(pw, { ...HUMAN, caseUid: 'c1', status: 'passed', trigger: 'wdio-retry' }),
    e => e.code === 'STATE_INVALID_INPUT');
  let p = m.projectAttempts(pw);
  assert.equal(p.byTrigger.initial, 1);
  assert.equal(p.byTrigger['playwright-retry'], 1);
  assert.equal(p.byTrigger['wdio-retry'], 0);
  assert.equal(p.flakyCases, 1);
  assert.equal(p.byClass.timeout, 1);
  assert.equal(p.integrity, true);

  let wdio = m.initRun({ ...HUMAN, engine: 'wdio', runKey: 'wdio-1' });
  wdio = m.recordAttempt(wdio, { ...HUMAN, caseUid: 'c2', status: 'failed', retry: 1,
    error: 'ECONNREFUSED driver socket', trigger: 'wdio-retry' });
  assert.equal(m.projectAttempts(wdio).byClass.infrastructure, 1);
  assert.equal(m.projectAttempts(wdio).byTrigger['wdio-retry'], 1);

  const stopped = m.transitionRun(pw, { ...HUMAN, to: 'cancelled' });
  const rerun = m.transitionRun(stopped, { ...HUMAN, to: 'running' });
  assert.equal(rerun.cycle, 1);
  assert.equal(rerun.attempts.length, 2, 'rerun preserves prior attempts');
  const again = m.recordAttempt(rerun, { ...HUMAN, caseUid: 'c1', status: 'passed', trigger: 'manual-rerun' });
  assert.equal(m.projectAttempts(again).byTrigger['manual-rerun'], 1);
  assert.equal(m.verifyStateDigest(again), true);
});

test('UT-305-03: cancel/interrupt/complete transitions are legal and failure cannot auto-pass', () => {
  let r = m.initRun({ ...HUMAN, engine: 'playwright', runKey: 'r2' });
  r = m.transitionRun(r, { ...HUMAN, to: 'running' });
  assert.equal(r.status, 'running');
  assert.throws(() => m.transitionRun(r, { ...HUMAN, to: 'passed' }), e => e.code === 'STATE_UNRESOLVED_FAILURE');
  const cancelled = m.transitionRun(r, { ...HUMAN, to: 'cancelled' });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.transitions.at(-1).from, 'running');
  assert.throws(() => m.recordAttempt(cancelled, { ...HUMAN, caseUid: 'c', status: 'passed' }),
    e => e.code === 'STATE_TERMINAL');
  const restarted = m.transitionRun(cancelled, { ...HUMAN, to: 'running' });
  const interrupted = m.transitionRun(restarted, { ...HUMAN, to: 'interrupted' });
  assert.equal(interrupted.status, 'interrupted');
  assert.equal(m.verifyStateDigest(interrupted), true);
  assert.throws(() => m.transitionRun(r, { ...HUMAN, to: 'queued' }), e => e.code === 'STATE_ILLEGAL_TRANSITION');
});

test('UT-305-04: AI identities, forbidden auto actions and unknown triggers are refused', () => {
  const r = m.initRun({ ...HUMAN, engine: 'wdio', runKey: 'r3' });
  for (const key of m.describeStateMachine().forbiddenAutoActions) {
    assert.throws(() => m.initRun({ ...HUMAN, engine: 'wdio', runKey: 'x', [key]: true }),
      e => e.code === 'STATE_HUMAN_ONLY_REQUIRED', key);
  }
  for (const actor of ['agent-auto', 'bot-1', 'ai-planner', 'auto']) {
    assert.throws(() => m.transitionRun(r, { ...HUMAN, actor, to: 'running' }),
      e => e.code === 'STATE_HUMAN_ONLY_REQUIRED', actor);
  }
  assert.throws(() => m.recordAttempt(r, { ...HUMAN, caseUid: 'c', status: 'passed', trigger: 'magic' }),
    e => e.code === 'STATE_INVALID_INPUT');
  assert.equal(m.classifyFailure({ status: 'passed', error: 'expect timeout' }), 'none');
  assert.equal(m.classifyFailure({ error: 'AssertionError: expected true' }), 'assertion');
});
