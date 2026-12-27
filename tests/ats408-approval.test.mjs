/**
 * ATS-408 UT：人工审批状态机、防篡改事件链、注入式步骤执行与 HTTP handler。
 * 零依赖 node --test；纯内存，不写仓库树、不 spawn 进程、不发起网络。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createPlanner } from '../server/ai/planner.mjs';
import { createGenerator } from '../server/ai/generator.mjs';
import { unifiedDiff } from '../server/ai/worktree/candidate.mjs';
import {
  APPROVAL_LOOP_CONTRACT_VERSION, APPROVAL_LOOP_DEFAULT_DISPOSITION,
  APPROVAL_LOOP_ERROR_CODES, APPROVAL_LOOP_HANDOFF_ACTION,
  applyToMain, approveSession, autoMerge, canonicalJson, commitCandidate,
  createApprovalLoopHandler, createApprovalSession, describeApprovalLoopContract,
  eventDigestOf, finishStep, replayEvents, rejectSession, reviewDigest,
  revokeSession, sha256Hex, startStep,
} from '../server/ai/approval/index.mjs';

const CANARY = 'C:\\ats408-ut-canary\\never-echo-this\\workspace';
const REQUIREMENTS = [{ requirementId: 'REQ-1', text: '昵称长度最多 20 个字符。昵称不得为空。' }];
const { intent } = await createPlanner().plan({ requirements: REQUIREMENTS });
const { draft } = await createGenerator().generate({ intent, requirements: REQUIREMENTS });
const CANDIDATE = `candidates/${draft.fileName}`;
const diff = unifiedDiff({
  oldText: '', newText: draft.code, fromLabel: '/dev/null',
  gitFromLabel: `a/${CANDIDATE}`, toLabel: `b/${CANDIDATE}`,
});
const { generatedAt, ...reproducible } = draft.provenance;

function makeReview(mutate = {}) {
  const refs = [
    { kind: 'digest', label: 'draft.sha256', value: sha256Hex(draft.code), source: 'ats406-result' },
  ];
  const body = {
    contract: 'ai-diff-review/v1',
    defaultDisposition: 'not-adopted',
    adoptionPolicy: 'human-only; no apply, merge, commit or execution',
    evidenceRefs: refs,
    files: [{ path: CANDIDATE, status: 'added', stats: diff.stats, hunks: [], evidenceRefs: refs, impactedTests: [] }],
    impactedTests: [],
    stats: diff.stats,
    summary: {
      files: 1, added: diff.stats.added, removed: 0, context: 0, hunks: diff.stats.hunks,
      evidenceRefs: 1, impactedTests: 0, impactedTestsUnknown: true, changedFiles: [CANDIDATE],
    },
    ...mutate,
  };
  return Object.freeze({ ...body, digest: reviewDigest(body) });
}

const REVIEW = makeReview();
const APPROVERS = ['Alice Reviewer', 'bob'];
const PRODUCER = 'ai:generator';
const HUMAN = { kind: 'human', id: 'alice reviewer' };
const RUNNER = { kind: 'runner', id: 'typecheck' };

const makeSession = () => createApprovalSession({
  review: REVIEW, approvers: APPROVERS, producedBy: PRODUCER,
});

const okEvidence = (source = 'runner:typecheck') => [
  { kind: 'check', label: 'exit', value: '0', source },
];
const okResult = (source) => ({
  ok: true, summary: 'checks passed', evidenceRefs: okEvidence(source), checks: { count: 1 },
});

function codeOf(fn) {
  try { fn(); return null; } catch (e) { return e?.code ?? null; }
}

function mockCall(handler, method, url, body, rawBody) {
  const listeners = new Map();
  const req = {
    method, url,
    on(event, fn) { listeners.set(event, fn); return req; },
    resume() { return req; },
  };
  const headers = {};
  const res = {
    status: 0, payload: null, headers,
    writeHead(status, h) { res.status = status; Object.assign(res.headers, h); },
    end(text) { res.payload = text; res.done = true; },
  };
  const promise = handler(req, res);
  queueMicrotask(() => {
    if (rawBody !== undefined) listeners.get('data')?.(Buffer.from(rawBody, 'utf8'));
    else if (body !== undefined) listeners.get('data')?.(Buffer.from(JSON.stringify(body), 'utf8'));
    listeners.get('end')?.();
  });
  return promise.then((handled) => ({ handled, status: res.status, payload: res.payload, headers }));
}

function fullChain(session = makeSession()) {
  let s = approveSession(session, { approver: 'Alice Reviewer', reviewDigest: REVIEW.digest });
  for (const step of ['typecheck', 'test-run', 'git-review']) {
    s = startStep(s, { step, actor: HUMAN });
    s = finishStep(s, {
      step, actor: HUMAN, outcome: 'passed',
      summary: `${step} passed`,
      evidenceRefs: okEvidence(`runner:${step}`),
      checks: { step },
    });
  }
  return s;
}

test('UT-01 deterministic session, genesis event and contract description', () => {
  const a = makeSession();
  const b = makeSession();
  assert.equal(a.contract, APPROVAL_LOOP_CONTRACT_VERSION);
  assert.equal(a.sessionId, b.sessionId);
  assert.equal(a.digest, b.digest);
  assert.match(a.sessionId, /^al_[0-9a-f]{24}$/);
  const genesisPayload = {
    contract: a.contract, reviewDigest: a.reviewDigest, producedBy: a.producedBy, approvers: a.approvers,
  };
  assert.equal(a.sessionId, `al_${sha256Hex(canonicalJson(genesisPayload)).slice(0, 24)}`);
  assert.equal(a.state, 'pending-approval');
  assert.equal(a.reviewDigest, REVIEW.digest);
  assert.equal(a.events.length, 1);
  assert.equal(a.events[0].seq, 1);
  assert.equal(a.events[0].type, 'session-created');
  assert.equal(a.events[0].from, null);
  assert.equal(a.events[0].to, 'pending-approval');
  assert.equal(a.events[0].prevEventDigest, '0'.repeat(64));
  assert.equal(a.events[0].eventDigest, eventDigestOf((({ eventDigest, ...rest }) => rest)(a.events[0])));
  assert.equal(replayEvents(a.events).digest, a.digest);
  const described = describeApprovalLoopContract();
  assert.equal(described.contract, APPROVAL_LOOP_CONTRACT_VERSION);
  assert.equal(described.defaultDisposition, APPROVAL_LOOP_DEFAULT_DISPOSITION);
  assert.ok(!JSON.stringify(described).includes(CANARY));
  assert.ok(!JSON.stringify(described).includes(':\\'));
  assert.ok(APPROVAL_LOOP_ERROR_CODES.includes('APPROVAL_LOOP_INTERNAL_ERROR'));
});

test('UT-02 ATS-407 review validation rejects invalid contract, digest and allowlist', () => {
  assert.equal(codeOf(() => createApprovalSession({
    review: { ...REVIEW, digest: 'f'.repeat(64) }, approvers: APPROVERS, producedBy: PRODUCER,
  })), 'APPROVAL_LOOP_REVIEW_INVALID');
  assert.equal(codeOf(() => createApprovalSession({
    review: { ...REVIEW, contract: 'unknown/v1' }, approvers: APPROVERS, producedBy: PRODUCER,
  })), 'APPROVAL_LOOP_REVIEW_INVALID');
  assert.equal(codeOf(() => createApprovalSession({
    review: { ...REVIEW, defaultDisposition: 'adopted' }, approvers: APPROVERS, producedBy: PRODUCER,
  })), 'APPROVAL_LOOP_REVIEW_INVALID');
  assert.equal(codeOf(() => createApprovalSession({
    review: REVIEW, approvers: [], producedBy: PRODUCER,
  })), 'APPROVAL_LOOP_REQUEST_INVALID');
  assert.equal(codeOf(() => createApprovalSession({
    review: REVIEW, approvers: [42], producedBy: PRODUCER,
  })), 'APPROVAL_LOOP_REQUEST_INVALID');
  assert.equal(codeOf(() => createApprovalSession({
    review: REVIEW, approvers: APPROVERS, producedBy: '',
  })), 'APPROVAL_LOOP_REQUEST_INVALID');
  assert.deepEqual(makeSession().approvers, ['alice reviewer', 'bob']);
});

test('UT-03 human allowlist, self-approval and AI approval are forbidden', () => {
  const s = makeSession();
  assert.equal(codeOf(() => approveSession(s, {
    approver: PRODUCER, reviewDigest: REVIEW.digest,
  })), 'APPROVAL_LOOP_SELF_APPROVAL_FORBIDDEN');
  assert.equal(codeOf(() => approveSession(s, {
    approver: ' AI:Generator ', reviewDigest: REVIEW.digest,
  })), 'APPROVAL_LOOP_SELF_APPROVAL_FORBIDDEN');
  assert.equal(codeOf(() => approveSession(s, {
    approver: { kind: 'ai', id: 'alice reviewer' }, reviewDigest: REVIEW.digest,
  })), 'APPROVAL_LOOP_AI_APPROVAL_FORBIDDEN');
  assert.equal(codeOf(() => rejectSession(s, {
    approver: { kind: 'runner', id: 'bob' },
  })), 'APPROVAL_LOOP_AI_APPROVAL_FORBIDDEN');
  assert.equal(codeOf(() => revokeSession(s, {
    approver: { kind: 'system', id: 'bob' },
  })), 'APPROVAL_LOOP_AI_APPROVAL_FORBIDDEN');
  assert.equal(codeOf(() => approveSession(s, {
    approver: 'outsider', reviewDigest: REVIEW.digest,
  })), 'APPROVAL_LOOP_APPROVER_INVALID');
});

test('UT-04 reviewDigest binding invalidates approval against a changed review', () => {
  const s = makeSession();
  assert.equal(codeOf(() => approveSession(s, {
    approver: 'Bob', reviewDigest: '0'.repeat(64),
  })), 'APPROVAL_LOOP_REVIEW_DIGEST_MISMATCH');
  const otherReview = makeReview({ summary: { changed: true } });
  assert.notEqual(otherReview.digest, REVIEW.digest);
  assert.equal(codeOf(() => approveSession(s, {
    approver: 'Bob', reviewDigest: otherReview.digest,
  })), 'APPROVAL_LOOP_REVIEW_DIGEST_MISMATCH');
  const approved = approveSession(s, { approver: 'Bob', reviewDigest: REVIEW.digest });
  assert.equal(approved.state, 'approved');
  assert.ok(approved.events.every((e) => e.reviewDigest === REVIEW.digest));
});

test('UT-05 no step starts before approval and each step requires its predecessor state', () => {
  const s = makeSession();
  for (const step of ['typecheck', 'test-run', 'git-review']) {
    assert.equal(codeOf(() => startStep(s, { step, actor: HUMAN })), 'APPROVAL_LOOP_NOT_APPROVED');
  }
  const approved = approveSession(s, { approver: 'Bob', reviewDigest: REVIEW.digest });
  assert.equal(codeOf(() => startStep(approved, { step: 'test-run', actor: HUMAN })), 'APPROVAL_LOOP_STATE_INVALID');
  assert.equal(codeOf(() => startStep(approved, { step: 'git-review', actor: HUMAN })), 'APPROVAL_LOOP_STATE_INVALID');
  const tcRun = startStep(approved, { step: 'typecheck', actor: RUNNER });
  assert.equal(tcRun.state, 'typecheck-running');
  assert.equal(tcRun.events.at(-1).type, 'step-started');
  assert.equal(codeOf(() => startStep(tcRun, { step: 'test-run', actor: HUMAN })), 'APPROVAL_LOOP_STATE_INVALID');
  assert.equal(codeOf(() => finishStep(tcRun, { step: 'test-run', actor: HUMAN, outcome: 'passed', ...okResult('runner:test-run') })), 'APPROVAL_LOOP_STATE_INVALID');
});

test('UT-06 full legal chain, event digests, replay and human-only handoff', () => {
  const s = fullChain();
  assert.deepEqual(
    s.events.map((e) => `${e.seq}:${e.type}:${e.from ?? 'null'}->${e.to}`),
    [
      '1:session-created:null->pending-approval',
      '2:approval-granted:pending-approval->approved',
      '3:step-started:approved->typecheck-running',
      '4:step-passed:typecheck-running->typecheck-passed',
      '5:step-started:typecheck-passed->test-running',
      '6:step-passed:test-running->test-passed',
      '7:step-started:test-passed->git-review-running',
      '8:step-passed:git-review-running->closed',
    ],
  );
  let prev = '0'.repeat(64);
  s.events.forEach((e, i) => {
    const { eventDigest, ...withoutDigest } = e;
    assert.equal(e.seq, i + 1);
    assert.equal(e.prevEventDigest, prev);
    assert.equal(eventDigest, eventDigestOf(withoutDigest));
    assert.equal(e.reviewDigest, REVIEW.digest);
    prev = eventDigest;
  });
  assert.equal(s.state, 'closed');
  assert.deepEqual(s.handoff, {
    mergeAction: APPROVAL_LOOP_HANDOFF_ACTION,
    reason: 'git-review passed; human-only handoff, no merge performed',
    reviewDigest: REVIEW.digest,
    eventCount: s.events.length,
  });
  assert.ok(!JSON.stringify(s).includes('merge performed by'));
  assert.equal(replayEvents(s.events).digest, s.digest);
  assert.equal(replayEvents(s.events, s.digest).session.state, 'closed');
  assert.equal(codeOf(() => startStep(s, { step: 'typecheck', actor: HUMAN })), 'APPROVAL_LOOP_STATE_INVALID');
});

test('UT-07 replayEvents rejects tampered payload, chain, seq, digest, transition and truncation', () => {
  const s = fullChain();
  const payloadTamper = s.events.map((e) => ({ ...e }));
  payloadTamper[3] = { ...payloadTamper[3], payload: { ...payloadTamper[3].payload, forged: true } };
  assert.equal(codeOf(() => replayEvents(payloadTamper)), 'APPROVAL_LOOP_EVENT_CHAIN_INVALID');

  const digestTamper = s.events.map((e) => ({ ...e }));
  digestTamper[2] = { ...digestTamper[2], eventDigest: '0'.repeat(64) };
  assert.equal(codeOf(() => replayEvents(digestTamper)), 'APPROVAL_LOOP_EVENT_CHAIN_INVALID');

  const chainBreak = s.events.map((e) => ({ ...e }));
  chainBreak[4] = { ...chainBreak[4], prevEventDigest: 'f'.repeat(64) };
  assert.equal(codeOf(() => replayEvents(chainBreak)), 'APPROVAL_LOOP_EVENT_CHAIN_INVALID');

  const seqBreak = s.events.map((e, i) => (i === 5 ? { ...e, seq: 99 } : { ...e }));
  assert.equal(codeOf(() => replayEvents(seqBreak)), 'APPROVAL_LOOP_EVENT_CHAIN_INVALID');

  const forgedTransition = s.events.map((e) => ({ ...e }));
  forgedTransition[1] = { ...forgedTransition[1], to: 'closed' };
  assert.equal(codeOf(() => replayEvents(forgedTransition)), 'APPROVAL_LOOP_EVENT_CHAIN_INVALID');

  assert.equal(replayEvents(s.events.slice(0, -1)).session.state, 'git-review-running');
  assert.equal(codeOf(() => replayEvents([...s.events, s.events.at(-1)])), 'APPROVAL_LOOP_EVENT_CHAIN_INVALID');
  assert.equal(codeOf(() => replayEvents([])), 'APPROVAL_LOOP_EVENT_CHAIN_INVALID');
  assert.equal(codeOf(() => replayEvents(s.events, 'f'.repeat(64))), 'APPROVAL_LOOP_EVENT_CHAIN_INVALID');

  const tamperedSession = { ...s, state: 'approved' };
  assert.equal(codeOf(() => approveSession(tamperedSession, {
    approver: 'Bob', reviewDigest: REVIEW.digest,
  })), 'APPROVAL_LOOP_EVENT_CHAIN_INVALID');
});

test('UT-08 step failures block downstream states', () => {
  let s = approveSession(makeSession(), { approver: 'Alice Reviewer', reviewDigest: REVIEW.digest });
  s = startStep(s, { step: 'typecheck', actor: RUNNER });
  s = finishStep(s, {
    step: 'typecheck', actor: RUNNER, outcome: 'failed',
    summary: 'typecheck failed', evidenceRefs: okEvidence('runner:typecheck'),
  });
  assert.equal(s.state, 'typecheck-failed');
  assert.equal(s.events.at(-1).type, 'step-failed');
  assert.equal(s.events.at(-1).payload.result.ok, false);
  assert.equal(codeOf(() => startStep(s, { step: 'test-run', actor: HUMAN })), 'APPROVAL_LOOP_STATE_INVALID');

  let t = approveSession(makeSession(), { approver: 'Alice Reviewer', reviewDigest: REVIEW.digest });
  for (const step of ['typecheck']) {
    t = startStep(t, { step, actor: RUNNER });
    t = finishStep(t, { step, actor: RUNNER, outcome: 'passed', ...okResult(`runner:${step}`) });
  }
  t = startStep(t, { step: 'test-run', actor: RUNNER });
  t = finishStep(t, {
    step: 'test-run', actor: RUNNER, outcome: 'failed',
    summary: 'tests failed', evidenceRefs: okEvidence('runner:test-run'),
  });
  assert.equal(t.state, 'test-failed');
  assert.equal(codeOf(() => startStep(t, { step: 'git-review', actor: HUMAN })), 'APPROVAL_LOOP_STATE_INVALID');

  let g = t;
  // git-review-blocked is reachable only from git-review-running; check that too.
  let u = approveSession(makeSession(), { approver: 'Alice Reviewer', reviewDigest: REVIEW.digest });
  for (const step of ['typecheck', 'test-run']) {
    u = startStep(u, { step, actor: RUNNER });
    u = finishStep(u, { step, actor: RUNNER, outcome: 'passed', ...okResult(`runner:${step}`) });
  }
  u = startStep(u, { step: 'git-review', actor: RUNNER });
  u = finishStep(u, {
    step: 'git-review', actor: RUNNER, outcome: 'blocked',
    summary: 'dirty worktree', evidenceRefs: okEvidence('runner:git-review'),
  });
  assert.equal(u.state, 'git-review-blocked');
  assert.equal(u.events.at(-1).type, 'git-review-blocked');
  assert.equal(u.handoff, undefined);
  assert.equal(codeOf(() => startStep(g, { step: 'git-review', actor: HUMAN })), 'APPROVAL_LOOP_STATE_INVALID');
});

test('UT-09 reject and revoke are human-only and revoke works from any non-terminal state', () => {
  const rejected = rejectSession(makeSession(), { approver: 'Bob', reason: 'needs changes' });
  assert.equal(rejected.state, 'rejected');
  assert.equal(codeOf(() => approveSession(rejected, { approver: 'Alice Reviewer', reviewDigest: REVIEW.digest })), 'APPROVAL_LOOP_STATE_INVALID');
  assert.equal(codeOf(() => startStep(rejected, { step: 'typecheck', actor: HUMAN })), 'APPROVAL_LOOP_NOT_APPROVED');

  const fromPending = revokeSession(makeSession(), { approver: 'Alice Reviewer', reason: 'withdrawn' });
  assert.equal(fromPending.state, 'revoked');
  const approved = approveSession(makeSession(), { approver: 'Alice Reviewer', reviewDigest: REVIEW.digest });
  const fromApproved = revokeSession(approved, { approver: 'bob' });
  assert.equal(fromApproved.state, 'revoked');
  const running = startStep(approved, { step: 'typecheck', actor: RUNNER });
  assert.equal(revokeSession(running, { approver: 'bob' }).state, 'revoked');
  assert.equal(codeOf(() => startStep(fromApproved, { step: 'typecheck', actor: HUMAN })), 'APPROVAL_LOOP_NOT_APPROVED');
  assert.equal(codeOf(() => revokeSession(rejected, { approver: 'bob' })), 'APPROVAL_LOOP_STATE_INVALID');
});

test('UT-10 evidenceRefs reject absolute paths, external links and malformed shapes', () => {
  const running = startStep(approveSession(makeSession(), {
    approver: 'Bob', reviewDigest: REVIEW.digest,
  }), { step: 'typecheck', actor: RUNNER });
  const badRefs = [
    [{ kind: 'file', label: 'leak', value: CANARY, source: 'runner:typecheck' }],
    [{ kind: 'file', label: 'unix', value: '/tmp/secret', source: 'runner:typecheck' }],
    [{ kind: 'file', label: 'unc', value: '\\\\host\\share', source: 'runner:typecheck' }],
    [{ kind: 'link', label: 'web', value: 'https://example.com/x', source: 'runner:typecheck' }],
    [{ kind: 'file', label: 'parent', value: '../escape', source: 'runner:typecheck' }],
    [{ kind: 'file', label: 'extra', value: 'ok', source: 'runner:typecheck', extra: 1 }],
    [{ kind: 'file', label: 'bad source', value: 'ok', source: 'external' }],
  ];
  for (const refs of badRefs) {
    assert.equal(codeOf(() => finishStep(running, {
      step: 'typecheck', actor: RUNNER, outcome: 'passed', summary: 'ok', evidenceRefs: refs,
    })), 'APPROVAL_LOOP_EVIDENCE_INVALID');
  }
  assert.equal(codeOf(() => finishStep(running, {
    step: 'typecheck', actor: RUNNER, outcome: 'passed', summary: CANARY, evidenceRefs: [],
  })), 'APPROVAL_LOOP_EVIDENCE_INVALID');
  assert.equal(codeOf(() => approveSession(makeSession(), {
    approver: 'Bob', reviewDigest: REVIEW.digest, reason: CANARY,
  })), 'APPROVAL_LOOP_EVIDENCE_INVALID');
});

test('UT-11 autoMerge, applyToMain and commitCandidate always refuse', () => {
  for (const fn of [autoMerge, applyToMain, commitCandidate]) {
    assert.equal(codeOf(() => fn(makeSession())), 'APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN');
    assert.equal(codeOf(() => fn()), 'APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN');
  }
});

test('UT-12 handler contract, session creation, events and non-family paths', async () => {
  const store = new Map();
  const handler = createApprovalLoopHandler({ store });
  assert.equal(await handler({ url: '/api/other', method: 'GET' }, {}), false);
  const contract = await mockCall(handler, 'GET', '/api/approval-loop/contract');
  assert.equal(contract.status, 200);
  assert.equal(contract.headers['Content-Type'], 'application/json; charset=utf-8');
  assert.equal(contract.headers['Cache-Control'], 'no-store');
  assert.equal(contract.headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(JSON.parse(contract.payload).contract, APPROVAL_LOOP_CONTRACT_VERSION);

  const created = await mockCall(handler, 'POST', '/api/approval-loop/sessions', {
    review: REVIEW, approvers: APPROVERS, producedBy: PRODUCER, canary: CANARY,
  });
  assert.equal(created.status, 201);
  const session = JSON.parse(created.payload);
  assert.equal(session.digest, makeSession().digest);
  assert.ok(!created.payload.includes(CANARY));
  assert.equal(store.size, 1);

  const got = await mockCall(handler, 'GET', `/api/approval-loop/sessions/${session.sessionId}`);
  assert.equal(got.status, 200);
  assert.equal(JSON.parse(got.payload).digest, session.digest);
  const events = await mockCall(handler, 'GET', `/api/approval-loop/sessions/${session.sessionId}/events`);
  assert.equal(events.status, 200);
  assert.equal(JSON.parse(events.payload).digest, session.digest);
  assert.equal(JSON.parse(events.payload).events.length, 1);
  assert.equal((await mockCall(handler, 'GET', '/api/approval-loop/sessions/nope')).status, 404);
  assert.equal(JSON.parse((await mockCall(handler, 'GET', '/api/approval-loop/contract', undefined)).payload).contract, APPROVAL_LOOP_CONTRACT_VERSION);
  assert.equal((await mockCall(handler, 'POST', '/api/approval-loop/contract', {})).status, 405);
  assert.equal((await mockCall(handler, 'GET', '/api/approval-loop/nope')).status, 404);
  assert.equal((await mockCall(handler, 'POST', '/api/approval-loop/auto-merge', {})).status, 403);
  assert.equal(JSON.parse((await mockCall(handler, 'POST', '/api/approval-loop/auto-merge', {})).payload).error, 'APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN');
});

test('UT-13 handler approve/reject/revoke error codes and 403 redaction', async () => {
  const handler = createApprovalLoopHandler();
  const created = await mockCall(handler, 'POST', '/api/approval-loop/sessions', {
    review: REVIEW, approvers: APPROVERS, producedBy: PRODUCER,
  });
  const id = JSON.parse(created.payload).sessionId;
  const approve = (body) => mockCall(handler, 'POST', `/api/approval-loop/sessions/${id}/approve`, body);
  assert.equal((await approve({ approver: PRODUCER, reviewDigest: REVIEW.digest })).status, 403);
  assert.equal(JSON.parse((await approve({ approver: PRODUCER, reviewDigest: REVIEW.digest })).payload).error, 'APPROVAL_LOOP_SELF_APPROVAL_FORBIDDEN');
  assert.equal(JSON.parse((await approve({ approver: { kind: 'ai', id: 'bob' }, reviewDigest: REVIEW.digest })).payload).error, 'APPROVAL_LOOP_AI_APPROVAL_FORBIDDEN');
  assert.equal(JSON.parse((await approve({ approver: 'Bob', reviewDigest: '0'.repeat(64) })).payload).error, 'APPROVAL_LOOP_REVIEW_DIGEST_MISMATCH');
  const ok = await approve({ approver: 'Bob', reviewDigest: REVIEW.digest, reason: 'approved' });
  assert.equal(ok.status, 200);
  assert.equal(JSON.parse(ok.payload).state, 'approved');
  const revoked = await mockCall(handler, 'POST', `/api/approval-loop/sessions/${id}/revoke`, { approver: 'Alice Reviewer' });
  assert.equal(revoked.status, 200);
  assert.equal(JSON.parse(revoked.payload).state, 'revoked');
  const rejected = await mockCall(handler, 'POST', '/api/approval-loop/sessions', {
    review: REVIEW, approvers: APPROVERS, producedBy: PRODUCER,
  }).then((r) => JSON.parse(r.payload).sessionId);
  const rej = await mockCall(handler, 'POST', `/api/approval-loop/sessions/${rejected}/reject`, { approver: 'Bob' });
  assert.equal(rej.status, 200);
  assert.equal(JSON.parse(rej.payload).state, 'rejected');
});

test('UT-14 handler steps require approval, injected runners and runner-derived outcomes', async () => {
  const runners = {
    typecheck: () => okResult('runner:typecheck'),
    'test-run': () => ({ ...okResult('runner:test-run'), ok: false, summary: 'test failed' }),
  };
  const handler = createApprovalLoopHandler({ runners });
  const id = JSON.parse((await mockCall(handler, 'POST', '/api/approval-loop/sessions', {
    review: REVIEW, approvers: APPROVERS, producedBy: PRODUCER,
  })).payload).sessionId;
  const step = (name, actor = { kind: 'human', id: 'bob' }) =>
    mockCall(handler, 'POST', `/api/approval-loop/sessions/${id}/steps/${name}`, { actor });

  const early = await step('typecheck');
  assert.equal(early.status, 400);
  assert.equal(JSON.parse(early.payload).error, 'APPROVAL_LOOP_NOT_APPROVED');
  assert.equal((await mockCall(handler, 'POST', `/api/approval-loop/sessions/${id}/approve`, {
    approver: 'Bob', reviewDigest: REVIEW.digest,
  })).status, 200);

  const tc = await step('typecheck');
  assert.equal(tc.status, 200);
  assert.equal(JSON.parse(tc.payload).state, 'typecheck-passed');
  const tr = await step('test-run');
  assert.equal(tr.status, 200);
  assert.equal(JSON.parse(tr.payload).state, 'test-failed');
  assert.equal(JSON.parse(tr.payload).events.at(-1).payload.result.ok, false);
  const blocked = await step('git-review');
  assert.equal(blocked.status, 400);
  assert.equal(JSON.parse(blocked.payload).error, 'APPROVAL_LOOP_STATE_INVALID');

  // Missing runner must never silently pass.
  const noRunner = createApprovalLoopHandler({ runners: {} });
  const id2 = JSON.parse((await mockCall(noRunner, 'POST', '/api/approval-loop/sessions', {
    review: REVIEW, approvers: APPROVERS, producedBy: PRODUCER,
  })).payload).sessionId;
  await mockCall(noRunner, 'POST', `/api/approval-loop/sessions/${id2}/approve`, {
    approver: 'Bob', reviewDigest: REVIEW.digest,
  });
  const unavailable = await mockCall(noRunner, 'POST', `/api/approval-loop/sessions/${id2}/steps/typecheck`, {
    actor: { kind: 'human', id: 'bob' },
  });
  assert.equal(unavailable.status, 400);
  assert.equal(JSON.parse(unavailable.payload).error, 'APPROVAL_LOOP_STEP_UNAVAILABLE');
  const events = await mockCall(noRunner, 'GET', `/api/approval-loop/sessions/${id2}/events`);
  // A 400 refusal must not mutate the session into a running state.
  assert.equal(JSON.parse(events.payload).events.at(-1).type, 'approval-granted');
  const state = await mockCall(noRunner, 'GET', `/api/approval-loop/sessions/${id2}`);
  assert.equal(JSON.parse(state.payload).state, 'approved');
});

test('UT-15 handler body limit, malformed body and 500 redaction', async () => {
  const failing = createApprovalLoopHandler({
    runners: { typecheck: () => { throw new Error(`internal stack with ${CANARY}`); } },
  });
  const id = JSON.parse((await mockCall(failing, 'POST', '/api/approval-loop/sessions', {
    review: REVIEW, approvers: APPROVERS, producedBy: PRODUCER,
  })).payload).sessionId;
  await mockCall(failing, 'POST', `/api/approval-loop/sessions/${id}/approve`, {
    approver: 'Bob', reviewDigest: REVIEW.digest,
  });
  const crashed = await mockCall(failing, 'POST', `/api/approval-loop/sessions/${id}/steps/typecheck`, {
    actor: { kind: 'human', id: 'bob' },
  });
  assert.equal(crashed.status, 500);
  assert.equal(crashed.payload, '{"error":"APPROVAL_LOOP_INTERNAL_ERROR"}');
  assert.ok(!crashed.payload.includes(CANARY));

  const handler = createApprovalLoopHandler();
  const malformed = await mockCall(handler, 'POST', '/api/approval-loop/sessions', undefined, '{bad json');
  assert.equal(malformed.status, 400);
  assert.equal(JSON.parse(malformed.payload).error, 'INVALID_REQUEST_BODY');
  const large = await mockCall(handler, 'POST', '/api/approval-loop/sessions', undefined, 'x'.repeat(1024 * 1024 + 10));
  assert.equal(large.status, 400);
  assert.equal(JSON.parse(large.payload).error, 'APPROVAL_LOOP_BODY_TOO_LARGE');
});
