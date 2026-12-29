/**
 * ATS-304 / ai-engine-evidence/v1 -- pure core unit tests.
 * Only node:crypto in the core; deterministic digests, engine-native
 * attachment preservation, human-only mutations.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../server/engines/model.mjs';
import { ENGINE_CONTRACT_VERSION, FORBIDDEN_AUTO_ACTIONS, describeEngineContract } from '../server/engines/contract.mjs';

const HUMAN = { actor: 'alice-qa', timestamp: '2026-12-29T00:00:00.000Z' };

test('UT-304-01: contract vocabulary is frozen', () => {
  const c = describeEngineContract();
  assert.equal(ENGINE_CONTRACT_VERSION, 'ai-engine-evidence/v1');
  assert.equal(c.contract, ENGINE_CONTRACT_VERSION);
  assert.deepEqual([...c.engines], ['playwright', 'wdio']);
  assert.ok(c.runStatus.includes('interrupted') && c.attemptStatus.includes('flaky'));
  assert.ok(c.evidenceKind.includes('trace') && c.evidenceKind.includes('video'));
  assert.equal(c.preservesNativeAttachments, true);
});

test('UT-304-02: human-only guard refuses AI identities and auto actions', () => {
  for (const key of FORBIDDEN_AUTO_ACTIONS) {
    assert.throws(() => m.normalizeRun({ ...HUMAN, engine: 'playwright', runKey: 'r1', [key]: true }),
      (e) => e.code === 'ENGINE_HUMAN_ONLY_REQUIRED', key);
  }
  for (const actor of ['agent-auto', 'bot-1', 'ai-planner', 'auto']) {
    assert.throws(() => m.normalizeRun({ ...HUMAN, engine: 'wdio', runKey: 'r1', actor }),
      (e) => e.code === 'ENGINE_HUMAN_ONLY_REQUIRED', actor);
  }
});

test('UT-304-03: dual-engine runs and attempts normalize with replayable digests', () => {
  const pw = m.normalizeRun({ ...HUMAN, engine: 'playwright', runKey: 'pw-1', projectId: 'p1',
    native: { reporter: 'junit', config: 'playwright.config.ts' } });
  const wdio = m.normalizeRun({ ...HUMAN, engine: 'wdio', runKey: 'wdio-1', projectId: 'p1',
    native: { service: 'tauri', capabilities: { platformName: 'windows' } } });
  assert.equal(m.verifyRunDigest(pw), true);
  assert.equal(m.verifyRunDigest(wdio), true);
  assert.equal(m.verifyRunDigest({ ...pw, status: 'failed' }), false);
  const a1 = m.normalizeAttempt(pw, { ...HUMAN, caseUid: 'tc_1', status: 'flaky', retry: 1, durationMs: 120,
    evidence: [{ kind: 'trace', uri: 'evidence/pw-1/trace.zip', sha256: 'a'.repeat(64), mimeType: 'application/zip',
      engineNative: { steps: 12, attachments: ['trace', 'network'] } }],
    engineNative: { workerIndex: 2 } });
  const a2 = m.normalizeAttempt(wdio, { ...HUMAN, caseUid: 'tc_1', status: 'passed', retry: 0, durationMs: 95,
    evidence: [{ kind: 'screenshot', uri: 'evidence/wdio-1/window.png', sha256: 'b'.repeat(64),
      engineNative: { windowTitle: 'AI Test Studio' } }],
    engineNative: { sessionId: 'wdio-session-1' } });
  assert.equal(m.verifyAttemptDigest(a1), true);
  assert.equal(m.verifyAttemptDigest(a2), true);
  assert.equal(m.verifyAttemptDigest({ ...a1, status: 'passed' }), false);
  const q = m.unifyQuery({ runs: [pw, wdio], attempts: [a1, a2] });
  assert.equal(q.summary.attempts, 2);
  assert.equal(q.summary.flaky, 1);
  assert.equal(q.summary.evidence, 2);
  assert.deepEqual(q.summary.byEngine, { playwright: 1, wdio: 1 });
  assert.equal(q.evidence.find(e => e.engine === 'playwright').engineNative.steps, 12);
  assert.equal(q.evidence.find(e => e.engine === 'wdio').engineNative.windowTitle, 'AI Test Studio');
  assert.equal(q.rows.find(r => r.engine === 'wdio').engineNative.sessionId, 'wdio-session-1');
});

test('UT-304-04: absolute local evidence paths and unknown vocabulary are refused', () => {
  const pw = m.normalizeRun({ ...HUMAN, engine: 'playwright', runKey: 'r1' });
  assert.throws(() => m.normalizeAttempt(pw, { ...HUMAN, caseUid: 'c', status: 'passed',
    evidence: [{ kind: 'log', uri: 'C:/Users/secret/log.txt' }] }),
    (e) => e.code === 'ENGINE_INVALID_INPUT');
  assert.throws(() => m.normalizeRun({ ...HUMAN, engine: 'selenium', runKey: 'r1' }),
    (e) => e.code === 'ENGINE_INVALID_INPUT');
  assert.throws(() => m.normalizeAttempt(pw, { ...HUMAN, caseUid: 'c', status: 'maybe' }),
    (e) => e.code === 'ENGINE_INVALID_INPUT');
});
