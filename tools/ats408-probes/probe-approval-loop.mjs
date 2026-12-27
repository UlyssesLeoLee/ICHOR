#!/usr/bin/env node
/**
 * ATS-408 可行性只读探针（纯内存、不写仓库树、不 spawn 进程、不发起网络）。
 *
 * 用真实 ATS-404 planner + ATS-405 generator + ATS-406 unifiedDiff 组装 ATS-407 review，
 * 实测人工审批状态机、防篡改事件链、注入式步骤执行与 handler 的 8 项核心口径。
 * Usage: node tools/ats408-probes/probe-approval-loop.mjs
 */
import { createPlanner } from '../../server/ai/planner.mjs';
import { createGenerator } from '../../server/ai/generator.mjs';
import { unifiedDiff } from '../../server/ai/worktree/candidate.mjs';
import {
  APPROVAL_LOOP_CONTRACT_VERSION, APPROVAL_LOOP_DEFAULT_DISPOSITION,
  APPROVAL_LOOP_ERROR_CODES, APPROVAL_LOOP_HANDOFF_ACTION,
  applyToMain, approveSession, autoMerge, canonicalJson, commitCandidate,
  createApprovalLoopHandler, createApprovalSession, describeApprovalLoopContract,
  eventDigestOf, finishStep, replayEvents, reviewDigest, sha256Hex, startStep,
} from '../../server/ai/approval/index.mjs';

const rows = [];
const record = (id, ok, detail) => {
  rows.push(Boolean(ok));
  console.log(`\n[${ok ? 'PASS' : 'FAIL'}] ${id}\n  ${String(detail).replace(/\n/g, '\n  ')}`);
};
const codeOf = (fn) => {
  try { fn(); return null; } catch (e) { return e?.code ?? null; }
};

console.log('=== ATS-408 approval loop feasibility probe ===');
console.log(`node      : ${process.version}`);
console.log(`platform  : ${process.platform} ${process.arch}`);
console.log('network   : NONE -- pure in-memory deterministic fixture');

const CANARY = 'C:\\ats408-canary\\never-echo-this\\workspace';
const REQUIREMENTS = [{ requirementId: 'REQ-1', text: '昵称长度最多 20 个字符。昵称不得为空。' }];
const { intent } = await createPlanner().plan({ requirements: REQUIREMENTS });
const { draft } = await createGenerator().generate({ intent, requirements: REQUIREMENTS });
const candidateRelative = `candidates/${draft.fileName}`;
const diff = unifiedDiff({
  oldText: '', newText: draft.code, fromLabel: '/dev/null',
  gitFromLabel: `a/${candidateRelative}`, toLabel: `b/${candidateRelative}`,
});
const { generatedAt, ...reproducible } = draft.provenance;
const result = {
  contract: 'worktree-candidate/v1',
  worktreePath: CANARY,
  baseCommit: 'a'.repeat(40),
  draft: { fileName: draft.fileName, sha256: sha256Hex(draft.code), provenance: reproducible },
  candidate: {
    relativePath: candidateRelative,
    sha256: sha256Hex(draft.code),
    bytes: Buffer.byteLength(draft.code, 'utf8'),
  },
  diff: {
    text: diff.text,
    relativePath: 'ats406-candidate.diff',
    sha256: sha256Hex(diff.text),
    stats: diff.stats,
  },
  createdAt: 1700000000000,
};
const refs = [
  { kind: 'digest', label: 'draft.sha256', value: result.draft.sha256, source: 'ats406-result' },
];
const reviewWithoutDigest = {
  contract: 'ai-diff-review/v1',
  defaultDisposition: 'not-adopted',
  adoptionPolicy: 'human-only; no apply, merge, commit or execution',
  evidenceRefs: refs,
  files: [{ path: candidateRelative, status: 'added', stats: diff.stats, hunks: [], evidenceRefs: refs, impactedTests: [] }],
  impactedTests: [],
  stats: diff.stats,
  summary: { files: 1, added: diff.stats.added, removed: 0, context: 0, hunks: diff.stats.hunks, evidenceRefs: 1, impactedTests: 0, impactedTestsUnknown: true, changedFiles: [candidateRelative] },
};
const review = Object.freeze({ ...reviewWithoutDigest, digest: reviewDigest(reviewWithoutDigest) });
const APPROVERS = ['Alice Reviewer', 'bob'];
const PRODUCER = 'ai:generator';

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

const session = createApprovalSession({ review, approvers: APPROVERS, producedBy: PRODUCER });
const again = createApprovalSession({ review, approvers: APPROVERS, producedBy: PRODUCER });
record('P1 deterministic session with recomputed ATS-407 review digest',
  session.sessionId === again.sessionId
  && session.digest === again.digest
  && /^al_[0-9a-f]{24}$/.test(session.sessionId)
  && session.reviewDigest === review.digest
  && session.reviewDigest === reviewDigest(reviewWithoutDigest)
  && session.state === 'pending-approval'
  && session.events.length === 1
  && session.events[0].seq === 1
  && session.events[0].prevEventDigest === '0'.repeat(64)
  && replayEvents(session.events).digest === session.digest,
  `sessionId=${session.sessionId} digest=${session.digest.slice(0, 16)}...`);

const tamperedReview = { ...reviewWithoutDigest, digest: 'f'.repeat(64) };
record('P2 invalid ATS-407 review is refused structurally',
  codeOf(() => createApprovalSession({ review: tamperedReview, approvers: APPROVERS, producedBy: PRODUCER })) === 'APPROVAL_LOOP_REVIEW_INVALID'
  && codeOf(() => createApprovalSession({ review: { ...review, contract: 'unknown/v1' }, approvers: APPROVERS, producedBy: PRODUCER })) === 'APPROVAL_LOOP_REVIEW_INVALID'
  && codeOf(() => createApprovalSession({ review, approvers: [], producedBy: PRODUCER })) === 'APPROVAL_LOOP_REQUEST_INVALID',
  'digest mismatch / bad contract / empty approvers -> refused');

record('P3 self-approval, AI approval and non-allowlist approval are forbidden',
  codeOf(() => approveSession(session, { approver: PRODUCER, reviewDigest: review.digest })) === 'APPROVAL_LOOP_SELF_APPROVAL_FORBIDDEN'
  && codeOf(() => approveSession(session, { approver: { kind: 'ai', id: 'alice' }, reviewDigest: review.digest })) === 'APPROVAL_LOOP_AI_APPROVAL_FORBIDDEN'
  && codeOf(() => approveSession(session, { approver: 'mallory', reviewDigest: review.digest })) === 'APPROVAL_LOOP_APPROVER_INVALID'
  && codeOf(() => approveSession(session, { approver: 'Alice Reviewer', reviewDigest: '0'.repeat(64) })) === 'APPROVAL_LOOP_REVIEW_DIGEST_MISMATCH',
  'self / non-human / outsider / digest mismatch -> refused');

record('P4 no step may start before approval',
  codeOf(() => startStep(session, { step: 'typecheck', actor: { kind: 'runner', id: 'typecheck' } })) === 'APPROVAL_LOOP_NOT_APPROVED',
  'pending-approval -> APPROVAL_LOOP_NOT_APPROVED');

const actor = { kind: 'human', id: 'alice reviewer' };
let s = approveSession(session, { approver: 'Alice Reviewer', reviewDigest: review.digest, reason: 'human review ok' });
const goodResult = {
  ok: true, summary: 'checks passed',
  evidenceRefs: [{ kind: 'check', label: 'exit', value: '0', source: 'runner:typecheck' }],
  checks: { files: 1 },
};
for (const step of ['typecheck', 'test-run', 'git-review']) {
  s = startStep(s, { step, actor });
  s = finishStep(s, { step, actor, outcome: 'passed', ...goodResult });
}
record('P5 full legal chain closes with human-only handoff and replay consistency',
  s.state === 'closed'
  && s.handoff?.mergeAction === APPROVAL_LOOP_HANDOFF_ACTION
  && s.handoff?.reviewDigest === review.digest
  && s.handoff?.eventCount === s.events.length
  && s.events.length === 8
  && replayEvents(s.events).digest === s.digest
  && !JSON.stringify(s).includes(CANARY),
  `state=${s.state} events=${s.events.length} handoff=${APPROVAL_LOOP_HANDOFF_ACTION}`);

const broken = s.events.map((ev) => ({ ...ev }));
broken[3] = { ...broken[3], payload: { ...broken[3].payload, status: 'tampered' } };
const chainErr = codeOf(() => replayEvents(broken));
const stateTampered = s.events.map((ev, i) => (i === 4 ? { ...ev, to: 'closed' } : { ...ev }));
record('P6 event chain tampering is detected by replay',
  chainErr === 'APPROVAL_LOOP_EVENT_CHAIN_INVALID'
  && codeOf(() => replayEvents(stateTampered)) === 'APPROVAL_LOOP_EVENT_CHAIN_INVALID'
  && s.events[3].eventDigest === eventDigestOf((({ eventDigest, ...rest }) => rest)(s.events[3])),
  `tampered payload -> ${chainErr}; forged transition -> refused`);

const running = startStep(approveSession(session, { approver: 'Alice Reviewer', reviewDigest: review.digest }),
  { step: 'typecheck', actor });
const badRefs = [{ kind: 'file', label: 'leak', value: CANARY, source: 'runner:typecheck' }];
record('P7 absolute-path evidence is rejected and landing paths always refuse',
  codeOf(() => finishStep(running, { step: 'typecheck', actor, outcome: 'passed', summary: 'ok', evidenceRefs: badRefs })) === 'APPROVAL_LOOP_EVIDENCE_INVALID'
  && codeOf(() => autoMerge()) === 'APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN'
  && codeOf(() => applyToMain()) === 'APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN'
  && codeOf(() => commitCandidate()) === 'APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN',
  'APPROVAL_LOOP_EVIDENCE_INVALID + 3x APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN');

const described = describeApprovalLoopContract();
const handler = createApprovalLoopHandler({ runners: { typecheck: () => goodResult } });
const contractRes = await mockCall(handler, 'GET', '/api/approval-loop/contract');
const autoMergeRes = await mockCall(handler, 'POST', '/api/approval-loop/auto-merge', {});
const createdRes = await mockCall(handler, 'POST', '/api/approval-loop/sessions',
  { review, approvers: APPROVERS, producedBy: PRODUCER, canary: CANARY });
const unrelated = await handler({ url: '/api/other', method: 'GET' }, {});
record('P8 handler routes, 403 auto-merge, redaction and clean contract',
  described.contract === APPROVAL_LOOP_CONTRACT_VERSION
  && described.defaultDisposition === APPROVAL_LOOP_DEFAULT_DISPOSITION
  && !JSON.stringify(described).includes(CANARY)
  && !JSON.stringify(described).includes(':\\')
  && contractRes.status === 200
  && autoMergeRes.status === 403
  && JSON.parse(autoMergeRes.payload).error === 'APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN'
  && createdRes.status === 201
  && !createdRes.payload.includes(CANARY)
  && unrelated === false
  && APPROVAL_LOOP_ERROR_CODES.includes('APPROVAL_LOOP_INTERNAL_ERROR'),
  `contract=200 auto-merge=403 created=201 unrelated=false`);

const pass = rows.filter(Boolean).length;
console.log(`\nPROBE pass: ${pass} / ${rows.length}`);
if (pass !== rows.length) process.exitCode = 1;
