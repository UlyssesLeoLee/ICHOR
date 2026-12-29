/**
 * ATS-311 / ai-trace-source-locator/v1 -- pure core unit tests and negative controls.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../server/engines/trace-locator.mjs';

const ROOT = 'F:/ICHOR/examples/real-browser-fixture';
const HUMAN = { actor: 'alice-qa' };
const trace = [
  JSON.stringify({ type: 'context-options', version: 10 }),
  JSON.stringify({ type: 'before', callId: 'a@1', title: 'Set content',
    stack: [{ file: 'F:\\ICHOR\\examples\\real-browser-fixture\\tests\\passing.spec.ts', line: 14, column: 14 }] }),
  JSON.stringify({ type: 'before', callId: 'a@2', title: 'Expect "toHaveText"',
    stack: [{ file: 'F:\\ICHOR\\examples\\real-browser-fixture\\tests\\passing.spec.ts', line: 15, column: 41 }] }),
  JSON.stringify({ type: 'before', callId: 'a@3', title: 'Duplicate title', stack: [] }),
  JSON.stringify({ type: 'before', callId: 'a@4', title: 'Duplicate title', stack: [] }),
  'not json',
];

test('UT-311-01: contract, normalization and path containment', () => {
  assert.equal(m.describeTraceLocator().contract, 'ai-trace-source-locator/v1');
  const loc = m.normalizeLocation({ file: 'F:\\ICHOR\\examples\\real-browser-fixture\\tests\\passing.spec.ts', line: 14, column: 14 },
    { allowedRoots: [ROOT] });
  assert.equal(loc.file, 'tests/passing.spec.ts');
  assert.equal(loc.line, 14);
  assert.throws(() => m.normalizeLocation({ file: 'C:/Windows/win.ini', line: 1, column: 0 }, { allowedRoots: [ROOT] }),
    e => e.code === 'TRACE_PATH_OUTSIDE_ROOT');
  assert.throws(() => m.normalizeLocation({ file: 'tests/../../secret.ts', line: 1, column: 0 }, { allowedRoots: [ROOT] }),
    e => e.code === 'TRACE_PATH_OUTSIDE_ROOT');
  assert.throws(() => m.normalizeLocation({ file: 'a.ts', line: 0, column: 0 }, { allowedRoots: [ROOT] }),
    e => e.code === 'TRACE_INVALID_INPUT');
});

test('UT-311-02: exact step location, ambiguity, missing stack and replayable digest', () => {
  const idx = m.indexSteps(trace, { allowedRoots: [ROOT] });
  assert.equal(idx.parsed, 5);
  assert.equal(idx.skipped, 1);
  assert.equal(idx.steps.length, 4);
  assert.equal(idx.digest, m.digestOf({ ...idx, digest: undefined }));
  const a = m.locateStep(idx, { ...HUMAN, title: 'Set content' });
  assert.equal(a.outcome, 'located');
  assert.equal(a.location.line, 14);
  assert.equal(a.digest, m.digestOf({ ...a, digest: undefined }));
  const amb = m.locateStep(idx, { ...HUMAN, title: 'Duplicate title' });
  assert.equal(amb.outcome, 'ambiguous-step');
  assert.deepEqual(amb.candidates, ['a@3', 'a@4']);
  const exact = m.locateStep(idx, { ...HUMAN, callId: 'a@3' });
  assert.equal(exact.outcome, 'source-not-found', 'no stack frame must never guess');
  assert.equal(m.locateStep(idx, { ...HUMAN, title: 'ghost' }).outcome, 'source-not-found');
});

test('UT-311-03: AI identities and forbidden auto actions are refused', () => {
  const idx = m.indexSteps(trace, { allowedRoots: [ROOT] });
  for (const actor of ['agent-auto', 'bot-1', 'ai-planner', 'auto']) {
    assert.throws(() => m.locateStep(idx, { actor, title: 'Set content' }),
      e => e.code === 'TRACE_HUMAN_ONLY_REQUIRED', actor);
  }
  assert.throws(() => m.locateStep(idx, { ...HUMAN, callId: 'a@1', autoApprove: true }),
    e => e.code === 'TRACE_HUMAN_ONLY_REQUIRED');
});
