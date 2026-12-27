/**
 * ATS-408 注入缺陷负控：M1–M12 每项核心断言在 os.tmpdir() 临时副本内注入缺陷，
 * 证明它会变红；同一断言同时对未变异源码验绿。仓库源码永远不动。
 *
 * Windows core.autocrlf=true 下检出为 CRLF，变异锚点匹配前统一规范化临时副本行尾为 LF。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { createPlanner } from '../server/ai/planner.mjs';
import { createGenerator } from '../server/ai/generator.mjs';
import { unifiedDiff } from '../server/ai/worktree/candidate.mjs';
import * as clean from '../server/ai/approval/index.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const CANARY = 'C:\\ats408-mutation-canary\\never-echo-this\\workspace';
const REQUIREMENTS = [{ requirementId: 'REQ-1', text: '昵称长度最多 20 个字符。昵称不得为空。' }];
const PRODUCER = 'ai:generator';
const APPROVERS = ['Alice Reviewer', 'bob'];
const HUMAN = { kind: 'human', id: 'alice reviewer' };
const RUNNER = { kind: 'runner', id: 'typecheck' };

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
    { kind: 'digest', label: 'draft.sha256', value: clean.sha256Hex(draft.code), source: 'ats406-result' },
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
  return Object.freeze({ ...body, digest: clean.reviewDigest(body) });
}

const REVIEW = makeReview();
const makeSession = (mod = clean, approvers = APPROVERS) => mod.createApprovalSession({
  review: REVIEW, approvers, producedBy: PRODUCER,
});
const okResult = (source = 'runner:typecheck') => ({
  ok: true, summary: 'checks passed',
  evidenceRefs: [{ kind: 'check', label: 'exit', value: '0', source }],
});
const codeOf = (fn) => {
  try { fn(); return null; } catch (e) { return e?.code ?? null; }
};

/** copies = [{ file: 'model.mjs', from, to }, ...] */
async function mutated(copies) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats408-mut-'));
  fs.cpSync(path.join(ROOT, 'server', 'ai', 'approval'), dir, { recursive: true });
  for (const { file, from, to } of copies) {
    const target = path.join(dir, file);
    // core.autocrlf=true 检出为 CRLF：锚点匹配前统一规范化为 LF。
    const text = fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n');
    assert.ok(text.includes(from), `mutation anchor missing in ${file}: ${from.slice(0, 100)}`);
    fs.writeFileSync(target, text.replace(from, to), 'utf8');
  }
  const mod = await import(`${pathToFileURL(path.join(dir, 'index.mjs')).href}?v=${Date.now()}-${Math.random()}`);
  return { mod, dir };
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

function fullChain(mod, session = makeSession(mod)) {
  let s = mod.approveSession(session, { approver: 'Alice Reviewer', reviewDigest: REVIEW.digest });
  for (const step of ['typecheck', 'test-run', 'git-review']) {
    s = mod.startStep(s, { step, actor: HUMAN });
    s = mod.finishStep(s, { step, actor: HUMAN, outcome: 'passed', ...okResult(`runner:${step}`) });
  }
  return s;
}

test('M1 self-approval gate disabled -> producer approves own candidate (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'model.mjs',
    from: "  if (normalized === session.producedBy) {\n    fail('APPROVAL_LOOP_SELF_APPROVAL_FORBIDDEN',",
    to: "  if (false && normalized === session.producedBy) {\n    fail('APPROVAL_LOOP_SELF_APPROVAL_FORBIDDEN',",
  }]);
  try {
    const session = makeSession(mod, [...APPROVERS, PRODUCER]);
    const mutant = mod.approveSession(session, { approver: PRODUCER, reviewDigest: REVIEW.digest });
    assert.equal(mutant.state, 'approved', 'the mutation allowed self-approval');
    assert.equal(codeOf(() => clean.approveSession(
      makeSession(clean, [...APPROVERS, PRODUCER]),
      { approver: PRODUCER, reviewDigest: REVIEW.digest },
    )), 'APPROVAL_LOOP_SELF_APPROVAL_FORBIDDEN');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M2 human-only approval gate disabled -> AI actor approves (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'model.mjs',
    from: "    if (approver.kind !== 'human') {\n      fail('APPROVAL_LOOP_AI_APPROVAL_FORBIDDEN',",
    to: "    if (false && approver.kind !== 'human') {\n      fail('APPROVAL_LOOP_AI_APPROVAL_FORBIDDEN',",
  }]);
  try {
    const mutant = mod.approveSession(makeSession(mod), {
      approver: { kind: 'ai', id: 'alice reviewer' }, reviewDigest: REVIEW.digest,
    });
    assert.equal(mutant.state, 'approved', 'the mutation allowed AI approval');
    assert.equal(codeOf(() => clean.approveSession(makeSession(), {
      approver: { kind: 'ai', id: 'alice reviewer' }, reviewDigest: REVIEW.digest,
    })), 'APPROVAL_LOOP_AI_APPROVAL_FORBIDDEN');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M3 reviewDigest binding disabled -> mismatched digest approves (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'model.mjs',
    from: '  if (options.reviewDigest !== current.reviewDigest) {',
    to: '  if (false && options.reviewDigest !== current.reviewDigest) {',
  }]);
  try {
    const mutant = mod.approveSession(makeSession(mod), {
      approver: 'Bob', reviewDigest: '0'.repeat(64),
    });
    assert.equal(mutant.state, 'approved', 'the mutation accepted a mismatched reviewDigest');
    assert.equal(codeOf(() => clean.approveSession(makeSession(), {
      approver: 'Bob', reviewDigest: '0'.repeat(64),
    })), 'APPROVAL_LOOP_REVIEW_DIGEST_MISMATCH');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M4 pre-approval step gate disabled -> step starts before approval (must be red)', async () => {
  const { mod, dir } = await mutated([
    {
      file: 'model.mjs',
      from: "function assertStepAllowed(session, step, expectedState, errorCode) {\n  if (session.state === 'pending-approval'",
      to: "function assertStepAllowed(session, step, expectedState, errorCode) {\n  return; // pre-approval gate disabled by mutation\n  if (session.state === 'pending-approval'",
    },
    {
      file: 'contract.mjs',
      from: "  'pending-approval': Object.freeze(['approved', 'rejected', 'revoked']),",
      to: "  'pending-approval': Object.freeze(['approved', 'rejected', 'revoked', 'typecheck-running']),",
    },
  ]);
  try {
    const mutant = mod.startStep(makeSession(mod), { step: 'typecheck', actor: RUNNER });
    assert.equal(mutant.state, 'typecheck-running', 'the mutation started a step before approval');
    assert.equal(codeOf(() => clean.startStep(makeSession(), { step: 'typecheck', actor: RUNNER })),
      'APPROVAL_LOOP_NOT_APPROVED');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M5 event chain link check disabled -> broken prevEventDigest passes replay (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'events.mjs',
    from: '  if (event.prevEventDigest !== expectedPrev) {',
    to: '  if (false && event.prevEventDigest !== expectedPrev) {',
  }]);
  try {
    const events = fullChain(mod).events.map((e) => ({ ...e }));
    const last = events.length - 1;
    const { eventDigest, ...withoutDigest } = events[last];
    events[last] = {
      ...withoutDigest,
      prevEventDigest: 'f'.repeat(64),
      eventDigest: mod.eventDigestOf({ ...withoutDigest, prevEventDigest: 'f'.repeat(64) }),
    };
    const mutant = mod.replayEvents(events);
    assert.equal(mutant.session.state, 'closed', 'the mutation accepted a broken event chain');
    assert.equal(codeOf(() => clean.replayEvents(events)), 'APPROVAL_LOOP_EVENT_CHAIN_INVALID');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M6 replay does not advance/verify state -> tampered replay returns stale state (must be red)', async () => {
  const { mod, dir } = await mutated([
    {
      file: 'events.mjs',
      from: '    if (event.from !== state) {',
      to: '    if (false && event.from !== state) {',
    },
    {
      file: 'events.mjs',
      from: '    if (!isLegalTransition(state, event.to)) {',
      to: '    if (false && !isLegalTransition(state, event.to)) {',
    },
    {
      file: 'events.mjs',
      from: '    state = event.to;',
      to: '    // state advancement disabled by mutation',
    },
  ]);
  try {
    const events = fullChain(clean).events;
    const mutant = mod.replayEvents(events);
    assert.equal(mutant.session.state, 'pending-approval', 'the mutation froze the replayed state');
    assert.equal(clean.replayEvents(events).session.state, 'closed');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M7 typecheck failure still enters test-run (must be red)', async () => {
  const { mod, dir } = await mutated([
    {
      file: 'model.mjs',
      from: "  'test-run': 'typecheck-passed',",
      to: "  'test-run': 'typecheck-failed',",
    },
    {
      file: 'contract.mjs',
      from: "  'typecheck-passed': Object.freeze(['test-running', 'revoked']),",
      to: "  'typecheck-passed': Object.freeze(['test-running', 'revoked']),\n  'typecheck-failed': Object.freeze(['test-running']),",
    },
  ]);
  try {
    let s = mod.approveSession(makeSession(mod), { approver: 'Bob', reviewDigest: REVIEW.digest });
    s = mod.startStep(s, { step: 'typecheck', actor: RUNNER });
    s = mod.finishStep(s, {
      step: 'typecheck', actor: RUNNER, outcome: 'failed',
      summary: 'typecheck failed', evidenceRefs: okResult('runner:typecheck').evidenceRefs,
    });
    assert.equal(s.state, 'typecheck-failed');
    const mutant = mod.startStep(s, { step: 'test-run', actor: HUMAN });
    assert.equal(mutant.state, 'test-running', 'the mutation entered test-run after typecheck failure');
    assert.equal(codeOf(() => clean.startStep(s, { step: 'test-run', actor: HUMAN })),
      'APPROVAL_LOOP_STATE_INVALID');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M8 test-run failure still enters git-review (must be red)', async () => {
  const { mod, dir } = await mutated([
    {
      file: 'model.mjs',
      from: "  'git-review': 'test-passed',",
      to: "  'git-review': 'test-failed',",
    },
    {
      file: 'contract.mjs',
      from: "  'test-passed': Object.freeze(['git-review-running', 'revoked']),",
      to: "  'test-passed': Object.freeze(['git-review-running', 'revoked']),\n  'test-failed': Object.freeze(['git-review-running']),",
    },
  ]);
  try {
    let s = mod.approveSession(makeSession(mod), { approver: 'Bob', reviewDigest: REVIEW.digest });
    for (const step of ['typecheck']) {
      s = mod.startStep(s, { step, actor: RUNNER });
      s = mod.finishStep(s, { step, actor: RUNNER, outcome: 'passed', ...okResult(`runner:${step}`) });
    }
    s = mod.startStep(s, { step: 'test-run', actor: RUNNER });
    s = mod.finishStep(s, {
      step: 'test-run', actor: RUNNER, outcome: 'failed',
      summary: 'tests failed', evidenceRefs: okResult('runner:test-run').evidenceRefs,
    });
    assert.equal(s.state, 'test-failed');
    const mutant = mod.startStep(s, { step: 'git-review', actor: HUMAN });
    assert.equal(mutant.state, 'git-review-running', 'the mutation entered git-review after test failure');
    assert.equal(codeOf(() => clean.startStep(s, { step: 'git-review', actor: HUMAN })),
      'APPROVAL_LOOP_STATE_INVALID');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M9 autoMerge refusal removed (core and handler) -> merge path succeeds (must be red)', async () => {
  const { mod, dir } = await mutated([
    {
      file: 'model.mjs',
      from: "  fail('APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN',\n    'automatic merge into the main workspace is forbidden; human-only handoff');",
      to: '  return { merged: true }; // mutation opens auto-merge',
    },
    {
      file: 'handler.mjs',
      from: "        err(res, 403, 'APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN');",
      to: '        respond(res, 200, { merged: true });',
    },
  ]);
  try {
    assert.deepEqual(mod.autoMerge(), { merged: true }, 'the mutation opened autoMerge');
    const res = await mockCall(mod.createApprovalLoopHandler(), 'POST', '/api/approval-loop/auto-merge', {});
    assert.equal(res.status, 200, 'the mutation opened the auto-merge HTTP route');
    assert.equal(codeOf(() => clean.autoMerge()), 'APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN');
    const cleanRes = await mockCall(clean.createApprovalLoopHandler(), 'POST', '/api/approval-loop/auto-merge', {});
    assert.equal(cleanRes.status, 403);
    assert.equal(JSON.parse(cleanRes.payload).error, 'APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M10 closed handoff claims a merge was performed (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'model.mjs',
    from: '      mergeAction: APPROVAL_LOOP_HANDOFF_ACTION,',
    to: "      mergeAction: 'merged into main by auto-merge',",
  }]);
  try {
    const mutant = fullChain(mod);
    assert.equal(mutant.handoff.mergeAction, 'merged into main by auto-merge',
      'the mutation claimed a merge was performed');
    assert.equal(fullChain(clean).handoff.mergeAction, 'human-only; not performed');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M11 handler echoes an absolute path -> canary leaks (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'handler.mjs',
    from: '        respond(res, 201, session);',
    to: '        respond(res, 201, { ...session, canary: body.canary });',
  }]);
  try {
    const body = { review: REVIEW, approvers: APPROVERS, producedBy: PRODUCER, canary: CANARY };
    const res = await mockCall(mod.createApprovalLoopHandler(), 'POST', '/api/approval-loop/sessions', body);
    assert.equal(JSON.parse(res.payload).canary, CANARY, 'the mutation leaked the absolute path');
    const cleanRes = await mockCall(clean.createApprovalLoopHandler(), 'POST', '/api/approval-loop/sessions', body);
    assert.equal(JSON.parse(cleanRes.payload).canary, undefined);
    assert.ok(!cleanRes.payload.includes(CANARY));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M12 error redaction disabled -> internal canary message leaks (must be red)', async () => {
  const { mod, dir } = await mutated([
    {
      file: 'handler.mjs',
      from: "  const sendInternalError = (res) => err(res, 500, 'APPROVAL_LOOP_INTERNAL_ERROR');",
      to: "  const sendInternalError = (res, e) => respond(res, 500, { error: 'APPROVAL_LOOP_INTERNAL_ERROR', message: String(e?.message ?? '') });",
    },
    {
      file: 'handler.mjs',
      from: '      sendInternalError(res);',
      to: '      sendInternalError(res, e);',
    },
  ]);
  const failing = () => { throw new Error(`secret stack with ${CANARY}`); };
  try {
    const mutantHandler = mod.createApprovalLoopHandler({ runners: { typecheck: failing } });
    const res = await mockCall(mutantHandler, 'POST', '/api/approval-loop/sessions', {
      review: REVIEW, approvers: APPROVERS, producedBy: PRODUCER,
    });
    const id = JSON.parse(res.payload).sessionId;
    await mockCall(mutantHandler, 'POST', `/api/approval-loop/sessions/${id}/approve`, {
      approver: 'Bob', reviewDigest: REVIEW.digest,
    });
    const crashed = await mockCall(mutantHandler, 'POST', `/api/approval-loop/sessions/${id}/steps/typecheck`, {
      actor: HUMAN,
    });
    assert.ok(JSON.parse(crashed.payload).message.includes(CANARY),
      'the mutation leaked the internal error message');

    const cleanHandler = clean.createApprovalLoopHandler({ runners: { typecheck: failing } });
    const cleanId = JSON.parse((await mockCall(cleanHandler, 'POST', '/api/approval-loop/sessions', {
      review: REVIEW, approvers: APPROVERS, producedBy: PRODUCER,
    })).payload).sessionId;
    await mockCall(cleanHandler, 'POST', `/api/approval-loop/sessions/${cleanId}/approve`, {
      approver: 'Bob', reviewDigest: REVIEW.digest,
    });
    const cleanCrash = await mockCall(cleanHandler, 'POST', `/api/approval-loop/sessions/${cleanId}/steps/typecheck`, {
      actor: HUMAN,
    });
    assert.equal(cleanCrash.payload, '{"error":"APPROVAL_LOOP_INTERNAL_ERROR"}');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
