/**
 * ATS-409 UT：ai-quality-gate/v1 契约、顺序闸门、断言守卫、防篡改链与 HTTP handler。
 * 零依赖 node --test；纯内存夹具，不产生任何仓库写入。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createApprovalSession, approveSession, reviewDigest } from '../server/ai/approval/index.mjs';
import {
  QUALITY_GATE_CHECKS, QUALITY_GATE_CONTRACT_VERSION, QUALITY_GATE_ERROR_CODES,
  QUALITY_GATE_HANDOFF_ACTION, QUALITY_GATE_MERGE_FORBIDDEN,
  canonicalJson, createQualityGate, createQualityGateHandler, describeQualityGateContract,
  evaluateCheck, forcePass, merge, commitCandidate, replayChecks, runQualityGate, sha256Hex,
} from '../server/ai/quality-gate/index.mjs';

const CANARY = 'C:\\ats409-ut-canary\\never-echo-this\\workspace';
const HUMAN = { kind: 'human', id: 'alice reviewer' };
const RUNNER = { kind: 'runner', id: 'quality-gate' };
const APPROVERS = ['Alice Reviewer', 'Bob'];
const PRODUCER = 'ai:generator';

function makeReview(override = {}) {
  const body = {
    contract: 'ai-diff-review/v1',
    defaultDisposition: 'not-adopted',
    adoptionPolicy: 'human-only; no apply, merge, commit or execution',
    evidenceRefs: [
      { kind: 'digest', label: 'draft.sha256', value: 'a'.repeat(64), source: 'ats406-result' },
    ],
    files: [],
    impactedTests: [],
    stats: { files: 0, added: 0, removed: 0, context: 0, hunks: 0 },
    summary: { files: 0, added: 0, removed: 0, context: 0, hunks: 0 },
    ...override,
  };
  return Object.freeze({ ...body, digest: reviewDigest(body) });
}

const REVIEW = makeReview();
const OTHER_REVIEW = makeReview({ summary: { files: 1 } });

function makeSession(review = REVIEW, state = 'approved') {
  let s = createApprovalSession({ review, approvers: APPROVERS, producedBy: PRODUCER });
  if (state === 'pending-approval') return s;
  s = approveSession(s, { approver: 'Alice Reviewer', reviewDigest: review.digest });
  return s;
}

function makeDecision(override = {}) {
  const body = {
    contract: 'ai-assertion-guard/v1',
    weakened: false,
    requiresHighRiskReview: false,
    ...override,
  };
  return Object.freeze({ ...body, digest: sha256Hex(canonicalJson(body)) });
}

const CLEAR = makeDecision();
const WEAKENED = makeDecision({ weakened: true, requiresHighRiskReview: true });
const HIGH_RISK = makeDecision({ requiresHighRiskReview: true });

const passingRunners = () => ({
  lint: () => ({ outcome: 'passed', summary: 'lint passed', evidenceRefs: [] }),
  typecheck: () => ({ outcome: 'passed', summary: 'typecheck passed', evidenceRefs: [] }),
  'controlled-retest': () => ({ outcome: 'passed', summary: 'retest passed', evidenceRefs: [] }),
});

const okRefs = (source = 'runner:lint') => ([
  { kind: 'check', label: 'exit', value: '0', source },
]);

function fullPass(session = makeSession(), decision = CLEAR) {
  let g = createQualityGate({ session, review: REVIEW, assertionDecision: decision });
  for (let i = 0; i < QUALITY_GATE_CHECKS.length; i += 1) {
    g = runQualityGate(g, { actor: RUNNER, runners: passingRunners() });
  }
  return g;
}

function codeOf(fn) {
  try { fn(); return null; } catch (e) { return e?.code ?? null; }
}

function mockCall(handler, method, url, body) {
  const listeners = new Map();
  const req = { method, url, on(event, fn) { listeners.set(event, fn); return req; }, resume() { return req; } };
  const res = { status: 0, payload: null, writeHead(status) { res.status = status; }, end(text) { res.payload = text; } };
  const promise = handler(req, res);
  queueMicrotask(() => {
    if (body !== undefined) listeners.get('data')?.(Buffer.from(JSON.stringify(body), 'utf8'));
    listeners.get('end')?.();
  });
  return promise.then((handled) => ({ handled, status: res.status, payload: res.payload }));
}

function mockCallRaw(handler, method, url, rawText) {
  const listeners = new Map();
  const req = { method, url, on(event, fn) { listeners.set(event, fn); return req; }, resume() { return req; } };
  const res = { status: 0, payload: null, writeHead(status) { res.status = status; }, end(text) { res.payload = text; } };
  const promise = handler(req, res);
  queueMicrotask(() => {
    listeners.get('data')?.(Buffer.from(rawText, 'utf8'));
    listeners.get('end')?.();
  });
  return promise.then((handled) => ({ handled, status: res.status, payload: res.payload }));
}

test('UT-01 contract version, strict checks order, error codes and sanitized description', () => {
  assert.equal(QUALITY_GATE_CONTRACT_VERSION, 'ai-quality-gate/v1');
  assert.deepEqual([...QUALITY_GATE_CHECKS], ['lint', 'typecheck', 'controlled-retest']);
  assert.ok(QUALITY_GATE_ERROR_CODES.includes('QUALITY_GATE_ASSERTION_DECISION_REQUIRED'));
  assert.ok(QUALITY_GATE_ERROR_CODES.includes('QUALITY_GATE_ASSERTION_WEAKENED'));
  assert.ok(QUALITY_GATE_ERROR_CODES.includes('QUALITY_GATE_MERGE_FORBIDDEN'));
  const described = describeQualityGateContract();
  assert.equal(described.contract, QUALITY_GATE_CONTRACT_VERSION);
  assert.deepEqual(described.checks, [...QUALITY_GATE_CHECKS]);
  assert.ok(!JSON.stringify(described).includes(CANARY));
  assert.ok(!JSON.stringify(described).includes(':\\'));
  assert.ok(!JSON.stringify(described).includes('/home/'));
});

test('UT-02 deterministic gateId/digest, initial blocked and deep freeze', () => {
  const a = createQualityGate({ session: makeSession(), review: REVIEW, assertionDecision: CLEAR });
  const b = createQualityGate({ session: makeSession(), review: REVIEW, assertionDecision: CLEAR });
  assert.equal(a.gateId, b.gateId);
  assert.match(a.gateId, /^qg_[0-9a-f]{24}$/);
  assert.equal(a.digest, b.digest);
  assert.equal(a.status, 'blocked');
  assert.equal(a.checks.length, 0);
  assert.equal(a.digest, sha256Hex(canonicalJson({ ...a, digest: undefined })));
  assert.ok(Object.isFrozen(a));
  assert.ok(Object.isFrozen(a.assertionGuard));
  assert.equal(a.assertionGuard.status, 'clear');
  const different = createQualityGate({
    session: makeSession(OTHER_REVIEW), review: OTHER_REVIEW, assertionDecision: CLEAR,
  });
  assert.notEqual(different.gateId, a.gateId);
});

test('UT-03 strict three-check order gate', () => {
  let g = createQualityGate({ session: makeSession(), review: REVIEW, assertionDecision: CLEAR });
  assert.equal(codeOf(() => evaluateCheck(g, {
    check: 'controlled-retest', actor: HUMAN, outcome: 'passed',
    summary: 'out of order', evidenceRefs: okRefs(),
  })), 'QUALITY_GATE_STATE_INVALID');
  for (const check of QUALITY_GATE_CHECKS) {
    g = evaluateCheck(g, {
      check, actor: RUNNER, outcome: 'passed', summary: `${check} passed`,
      evidenceRefs: okRefs(`runner:${check}`),
    });
    assert.equal(g.checks.at(-1).check, check);
  }
  assert.equal(g.status, 'passed');
  assert.equal(g.handoff.mergeAction, QUALITY_GATE_HANDOFF_ACTION);
  assert.equal(replayChecks(g.checks, g.digest).digest, g.digest);
  assert.equal(codeOf(() => evaluateCheck(g, {
    check: 'lint', actor: RUNNER, outcome: 'passed', summary: 'again', evidenceRefs: [],
  })), 'QUALITY_GATE_STATE_INVALID');
});

test('UT-04 missing runner never silently passes', () => {
  const g = createQualityGate({ session: makeSession(), review: REVIEW, assertionDecision: CLEAR });
  assert.equal(codeOf(() => runQualityGate(g, { actor: RUNNER, runners: {} })),
    'QUALITY_GATE_STEP_UNAVAILABLE');
  assert.equal(codeOf(() => runQualityGate(g, { actor: RUNNER, runners: { lint: null } })),
    'QUALITY_GATE_STEP_UNAVAILABLE');
  const unchanged = createQualityGate({ session: makeSession(), review: REVIEW, assertionDecision: CLEAR });
  assert.equal(g.digest, unchanged.digest);
  assert.equal(g.status, 'blocked');
  assert.equal(g.checks.length, 0);
});

test('UT-05 runner failure blocks all downstream checks', () => {
  const calls = [];
  const runners = {
    lint: () => { calls.push('lint'); return { outcome: 'failed', summary: 'lint failed', evidenceRefs: [] }; },
    typecheck: () => { calls.push('typecheck'); return { outcome: 'passed', summary: 'ok', evidenceRefs: [] }; },
    'controlled-retest': () => { calls.push('controlled-retest'); return { outcome: 'passed', summary: 'ok', evidenceRefs: [] }; },
  };
  let g = createQualityGate({ session: makeSession(), review: REVIEW, assertionDecision: CLEAR });
  g = runQualityGate(g, { actor: RUNNER, runners });
  assert.equal(g.status, 'failed');
  assert.equal(g.checks.length, 1);
  assert.equal(codeOf(() => runQualityGate(g, { actor: RUNNER, runners })),
    'QUALITY_GATE_STATE_INVALID');
  assert.deepEqual(calls, ['lint'], 'downstream runner must not be invoked');
});

test('UT-06 runner exception or invalid result refuses downstream without leaking canary', () => {
  const g = createQualityGate({ session: makeSession(), review: REVIEW, assertionDecision: CLEAR });
  const throwing = {
    lint: () => { throw new Error(`internal stack mentioning ${CANARY}`); },
    typecheck: () => ({ outcome: 'passed', summary: 'ok', evidenceRefs: [] }),
  };
  let err;
  try { runQualityGate(g, { actor: RUNNER, runners: throwing }); }
  catch (e) { err = e; }
  assert.equal(err.code, 'QUALITY_GATE_STEP_UNAVAILABLE');
  assert.ok(!String(err.message).includes(CANARY));
  assert.equal(codeOf(() => runQualityGate(g, {
    actor: RUNNER, runners: { lint: () => ({ ok: true, summary: 'pretend pass' }) },
  })), 'QUALITY_GATE_STEP_UNAVAILABLE');
});

test('UT-07 missing assertionDecision is never treated as no weakening', () => {
  const g = createQualityGate({ session: makeSession(), review: REVIEW });
  assert.equal(g.assertionGuard.status, 'decision-required');
  assert.equal(g.assertionGuard.verdict, 'QUALITY_GATE_ASSERTION_DECISION_REQUIRED');
  assert.equal(g.status, 'blocked');
  assert.equal(codeOf(() => runQualityGate(g, { actor: RUNNER, runners: passingRunners() })),
    'QUALITY_GATE_ASSERTION_DECISION_REQUIRED');
  assert.equal(codeOf(() => evaluateCheck(g, {
    check: 'lint', actor: RUNNER, outcome: 'passed', summary: 'nope', evidenceRefs: [],
  })), 'QUALITY_GATE_ASSERTION_DECISION_REQUIRED');
  assert.equal(g.checks.length, 0);
});

test('UT-08 weakened or high-risk assertionDecision blocks the gate', () => {
  for (const decision of [WEAKENED, HIGH_RISK]) {
    const g = createQualityGate({ session: makeSession(), review: REVIEW, assertionDecision: decision });
    assert.equal(g.status, 'blocked');
    assert.equal(g.assertionGuard.status, 'weakened');
    assert.equal(g.assertionGuard.verdict, 'QUALITY_GATE_ASSERTION_WEAKENED');
    assert.equal(codeOf(() => runQualityGate(g, { actor: RUNNER, runners: passingRunners() })),
      'QUALITY_GATE_ASSERTION_WEAKENED');
    assert.equal(g.checks.length, 0);
  }
  const vetoed = createQualityGate({ session: makeSession(), review: REVIEW, assertionDecision: CLEAR });
  assert.equal(codeOf(() => runQualityGate(vetoed, {
    actor: RUNNER, runners: passingRunners(), assertionDecision: WEAKENED,
  })), 'QUALITY_GATE_ASSERTION_WEAKENED');
});

test('UT-09 reviewDigest binding and swapped review invalidates the gate', () => {
  assert.equal(codeOf(() => createQualityGate({
    session: makeSession(REVIEW), review: OTHER_REVIEW, assertionDecision: CLEAR,
  })), 'QUALITY_GATE_REVIEW_DIGEST_MISMATCH');
  const tampered = { ...REVIEW, summary: { files: 42 } };
  assert.equal(codeOf(() => createQualityGate({
    session: makeSession(REVIEW), review: tampered, assertionDecision: CLEAR,
  })), 'QUALITY_GATE_REVIEW_INVALID');
  const foreign = makeReview({ evidenceRefs: [
    { kind: 'digest', label: 'draft.sha256', value: 'b'.repeat(64), source: 'ats406-result' },
  ] });
  assert.equal(codeOf(() => createQualityGate({
    session: makeSession(foreign), review: REVIEW, assertionDecision: CLEAR,
  })), 'QUALITY_GATE_REVIEW_DIGEST_MISMATCH');
});

test('UT-10 ATS-408 approval state and session chain validation', () => {
  const pending = makeSession(REVIEW, 'pending-approval');
  assert.equal(codeOf(() => createQualityGate({
    session: pending, review: REVIEW, assertionDecision: CLEAR,
  })), 'QUALITY_GATE_NOT_APPROVED');
  const approved = makeSession();
  const closed = { ...approved, state: 'closed' };
  assert.equal(codeOf(() => createQualityGate({
    session: closed, review: REVIEW, assertionDecision: CLEAR,
  })), 'QUALITY_GATE_SESSION_INVALID');
  const tamperedEvent = { ...approved.events.at(-1), payload: { decision: 'approved', forged: true } };
  const forged = { ...approved, events: [...approved.events.slice(0, -1), tamperedEvent] };
  assert.equal(codeOf(() => createQualityGate({
    session: forged, review: REVIEW, assertionDecision: CLEAR,
  })), 'QUALITY_GATE_SESSION_INVALID');
});

test('UT-11 evidenceRefs and summary reject absolute paths, UNC, drive letters and external links', () => {
  const g = createQualityGate({ session: makeSession(), review: REVIEW, assertionDecision: CLEAR });
  const badValues = [
    '/etc/passwd', '\\\\server\\share\\file', 'C:\\work\\secret',
    'https://example.com/evidence', 'http://127.0.0.1/x', 'file:///tmp/x',
    '../outside', 'a\\b',
  ];
  for (const value of badValues) {
    assert.equal(codeOf(() => evaluateCheck(g, {
      check: 'lint', actor: RUNNER, outcome: 'passed', summary: 'ok',
      evidenceRefs: [{ kind: 'check', label: 'x', value, source: 'runner:lint' }],
    })), 'QUALITY_GATE_EVIDENCE_INVALID', `must reject ${value}`);
  }
  assert.equal(codeOf(() => evaluateCheck(g, {
    check: 'lint', actor: RUNNER, outcome: 'passed', summary: CANARY, evidenceRefs: [],
  })), 'QUALITY_GATE_EVIDENCE_INVALID');
});

test('UT-12 replayChecks detects chain, digest, order and state tampering', () => {
  const g = fullPass();
  assert.equal(replayChecks(g.checks).digest, g.digest);
  assert.equal(codeOf(() => replayChecks(g.checks, '0'.repeat(64))), 'QUALITY_GATE_CHAIN_INVALID');
  const badDigest = g.checks.map((c, i) => (i === 1 ? { ...c, checkDigest: 'b'.repeat(64) } : c));
  assert.equal(codeOf(() => replayChecks(badDigest, g.digest)), 'QUALITY_GATE_CHAIN_INVALID');
  const badOutcome = g.checks.map((c, i) => (i === 0 ? { ...c, outcome: 'failed' } : c));
  assert.equal(codeOf(() => replayChecks(badOutcome)), 'QUALITY_GATE_CHAIN_INVALID');
  const badOrder = [g.checks[1], g.checks[0], g.checks[2]];
  assert.equal(codeOf(() => replayChecks(badOrder)), 'QUALITY_GATE_CHAIN_INVALID');
  const missing = g.checks.slice(0, 2);
  assert.equal(replayChecks(missing).gate.status, 'blocked');
  assert.notEqual(replayChecks(missing).digest, g.digest);
  assert.equal(codeOf(() => replayChecks(missing, g.digest)), 'QUALITY_GATE_CHAIN_INVALID');
});

test('UT-13 forcePass, merge and commitCandidate always throw', () => {
  for (const fn of [forcePass, merge, commitCandidate]) {
    assert.equal(codeOf(() => fn()), QUALITY_GATE_MERGE_FORBIDDEN);
  }
});

test('UT-14 handler contract, create, get, checks and run routes', async () => {
  let calls = 0;
  const handler = createQualityGateHandler({
    runners: Object.fromEntries(QUALITY_GATE_CHECKS.map((c) => [c, () => {
      calls += 1;
      return { outcome: 'passed', summary: `${c} ok`, evidenceRefs: okRefs(`runner:${c}`) };
    }])),
  });
  assert.equal(await handler({ url: '/api/other', method: 'GET' }, {}), false);
  const contract = await mockCall(handler, 'GET', '/api/quality-gate/contract');
  assert.equal(contract.status, 200);
  assert.equal(JSON.parse(contract.payload).contract, QUALITY_GATE_CONTRACT_VERSION);
  const created = await mockCall(handler, 'POST', '/api/quality-gate/gates', {
    session: makeSession(), review: REVIEW, assertionDecision: CLEAR,
  });
  assert.equal(created.status, 201);
  const gate = JSON.parse(created.payload);
  const id = gate.gateId;
  assert.equal(gate.status, 'blocked');
  assert.equal((await mockCall(handler, 'GET', `/api/quality-gate/gates/${id}`)).status, 200);
  assert.equal((await mockCall(handler, 'GET', `/api/quality-gate/gates/${id}/checks`)).status, 200);
  for (let i = 0; i < QUALITY_GATE_CHECKS.length; i += 1) {
    const run = await mockCall(handler, 'POST', `/api/quality-gate/gates/${id}/run`, { actor: RUNNER });
    assert.equal(run.status, 200);
  }
  assert.equal(calls, 3);
  const final = JSON.parse((await mockCall(handler, 'GET', `/api/quality-gate/gates/${id}`)).payload);
  assert.equal(final.status, 'passed');
  assert.equal(final.handoff.mergeAction, QUALITY_GATE_HANDOFF_ACTION);
  const checksRes = await mockCall(handler, 'GET', `/api/quality-gate/gates/${id}/checks`);
  assert.equal(JSON.parse(checksRes.payload).digest, final.digest);
});

test('UT-15 handler 403 force-pass/merge, 404, 405 and body-injected runner ignored', async () => {
  let injectedRan = false;
  const handler = createQualityGateHandler({
    runners: { lint: () => ({ outcome: 'failed', summary: 'real runner failed', evidenceRefs: [] }) },
  });
  const forced = await mockCall(handler, 'POST', '/api/quality-gate/gates/gq_unknown/force-pass', {});
  assert.equal(forced.status, 403);
  assert.equal(JSON.parse(forced.payload).error, QUALITY_GATE_MERGE_FORBIDDEN);
  const merged = await mockCall(handler, 'POST', '/api/quality-gate/merge', {});
  assert.equal(merged.status, 403);
  assert.equal(JSON.parse(merged.payload).error, QUALITY_GATE_MERGE_FORBIDDEN);
  const missing = await mockCall(handler, 'GET', '/api/quality-gate/nope');
  assert.equal(missing.status, 404);
  assert.equal(JSON.parse(missing.payload).error, 'NOT_FOUND');
  const wrongMethod = await mockCall(handler, 'POST', '/api/quality-gate/contract', {});
  assert.equal(wrongMethod.status, 405);
  assert.equal(JSON.parse(wrongMethod.payload).error, 'METHOD_NOT_ALLOWED');

  const created = await mockCall(handler, 'POST', '/api/quality-gate/gates', {
    session: makeSession(), review: REVIEW, assertionDecision: CLEAR,
  });
  const id = JSON.parse(created.payload).gateId;
  const run = await mockCall(handler, 'POST', `/api/quality-gate/gates/${id}/run`, {
    actor: RUNNER,
    runners: { lint: () => { injectedRan = true; return { outcome: 'passed', summary: 'injected' }; } },
  });
  assert.equal(injectedRan, false, 'body-injected runner code must never run');
  assert.equal(run.status, 200);
  assert.equal(JSON.parse(run.payload).status, 'failed', 'only the pre-injected runner drives the outcome');
});

test('UT-16 handler 400 error codes, 1MB body limit and invalid JSON', async () => {
  const handler = createQualityGateHandler({ runners: {} });
  const noDecision = await mockCall(handler, 'POST', '/api/quality-gate/gates', {
    session: makeSession(), review: REVIEW,
  });
  assert.equal(noDecision.status, 201);
  const id = JSON.parse(noDecision.payload).gateId;
  const blockedRun = await mockCall(handler, 'POST', `/api/quality-gate/gates/${id}/run`, { actor: RUNNER });
  assert.equal(blockedRun.status, 400);
  assert.equal(JSON.parse(blockedRun.payload).error, 'QUALITY_GATE_ASSERTION_DECISION_REQUIRED');
  const weakened = await mockCall(handler, 'POST', '/api/quality-gate/gates', {
    session: makeSession(), review: REVIEW, assertionDecision: WEAKENED,
  });
  assert.equal(weakened.status, 201);
  assert.equal(JSON.parse(weakened.payload).assertionGuard.verdict, 'QUALITY_GATE_ASSERTION_WEAKENED');
  const mismatch = await mockCall(handler, 'POST', '/api/quality-gate/gates', {
    session: makeSession(REVIEW), review: OTHER_REVIEW, assertionDecision: CLEAR,
  });
  assert.equal(mismatch.status, 400);
  assert.equal(JSON.parse(mismatch.payload).error, 'QUALITY_GATE_REVIEW_DIGEST_MISMATCH');
  const tooLarge = await mockCall(handler, 'POST', '/api/quality-gate/gates', {
    session: makeSession(), review: REVIEW, padding: 'x'.repeat(1024 * 1024 + 10),
  });
  assert.equal(tooLarge.status, 400);
  assert.equal(JSON.parse(tooLarge.payload).error, 'QUALITY_GATE_BODY_TOO_LARGE');
  const invalid = await mockCallRaw(handler, 'POST', '/api/quality-gate/gates', '{bad json');
  assert.equal(invalid.status, 400);
  assert.equal(invalid.payload, '{"error":"INVALID_REQUEST_BODY"}');
});

test('UT-17 handler 500 redaction and no absolute path echo', async () => {
  const store = {
    get() { throw new Error(`secret stack with ${CANARY}`); },
    set() {},
  };
  const handler = createQualityGateHandler({ store });
  const res = await mockCall(handler, 'GET', '/api/quality-gate/gates/gq_anything');
  assert.equal(res.status, 500);
  assert.equal(res.payload, '{"error":"QUALITY_GATE_INTERNAL_ERROR"}');
  assert.ok(!res.payload.includes(CANARY));

  const clean = createQualityGateHandler();
  const created = await mockCall(clean, 'POST', '/api/quality-gate/gates', {
    session: makeSession(), review: REVIEW, assertionDecision: CLEAR, canary: CANARY,
  });
  assert.equal(created.status, 201);
  assert.ok(!created.payload.includes(CANARY));
});
