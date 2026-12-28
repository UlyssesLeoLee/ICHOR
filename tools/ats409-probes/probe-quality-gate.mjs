#!/usr/bin/env node
/**
 * ATS-409 只读可行性探针：实测 ai-quality-gate/v1 契约的 8 项核心不变量。
 * 纯内存，无网络、无仓库写入；末行固定输出 PROBE pass: N / N。
 */
import {
  QUALITY_GATE_CHECKS, QUALITY_GATE_CONTRACT_VERSION, QUALITY_GATE_ERROR_CODES,
  canonicalJson, createQualityGate, createQualityGateHandler, describeQualityGateContract,
  evaluateCheck, forcePass, merge, commitCandidate, replayChecks, runQualityGate, sha256Hex,
} from '../../server/ai/quality-gate/index.mjs';
import {
  approveSession, createApprovalSession, reviewDigest,
} from '../../server/ai/approval/index.mjs';

const results = [];
const check = async (id, label, fn) => {
  try {
    const detail = await fn();
    results.push(true);
    console.log(`[PASS] ${id} ${label}`);
    if (detail) console.log(`  ${detail}`);
  } catch (e) {
    results.push(false);
    console.log(`[FAIL] ${id} ${label}: ${e?.message ?? e}`);
  }
};
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

const reviewBody = {
  contract: 'ai-diff-review/v1',
  defaultDisposition: 'not-adopted',
  adoptionPolicy: 'human-only; no apply, merge, commit or execution',
  evidenceRefs: [{ kind: 'digest', label: 'draft.sha256', value: 'a'.repeat(64), source: 'ats406-result' }],
  files: [],
  impactedTests: [],
  stats: { files: 0, added: 0, removed: 0, context: 0, hunks: 0 },
  summary: { files: 0, added: 0, removed: 0, context: 0, hunks: 0 },
};
const review = { ...reviewBody, digest: reviewDigest(reviewBody) };
let session = createApprovalSession({ review, approvers: ['Alice'], producedBy: 'ai:generator' });
session = approveSession(session, { approver: 'Alice', reviewDigest: review.digest });
const decisionBody = { contract: 'ai-assertion-guard/v1', weakened: false, requiresHighRiskReview: false };
const clear = { ...decisionBody, digest: sha256Hex(canonicalJson(decisionBody)) };
const weakenBody = { contract: 'ai-assertion-guard/v1', weakened: true, requiresHighRiskReview: true };
const weakened = { ...weakenBody, digest: sha256Hex(canonicalJson(weakenBody)) };
const actor = { kind: 'runner', id: 'probe' };
const runners = Object.fromEntries(QUALITY_GATE_CHECKS.map((c) => [c, () => ({
  outcome: 'passed', summary: `${c} ok`, evidenceRefs: [],
})]));
const codeOf = (fn) => { try { fn(); return null; } catch (e) { return e?.code ?? null; } };

console.log('=== ATS-409 quality gate feasibility probe ===');
console.log(`node      : ${process.version}`);
console.log(`platform  : ${process.platform} ${process.arch}`);
console.log('network   : NONE -- pure in-memory deterministic fixture');

await check('P1', 'contract version, checks order and sanitized description', () => {
  const d = describeQualityGateContract();
  assert(d.contract === QUALITY_GATE_CONTRACT_VERSION, 'contract version mismatch');
  assert(JSON.stringify(d.checks) === JSON.stringify(['lint', 'typecheck', 'controlled-retest']), 'checks order');
  assert(!JSON.stringify(d).includes(':\\'), 'absolute path shape in contract');
  assert(QUALITY_GATE_ERROR_CODES.includes('QUALITY_GATE_MERGE_FORBIDDEN'), 'missing error code');
  return `contract=${d.contract} checks=${d.checks.join('->')}`;
});

await check('P2', 'deterministic gateId and digest with deep freeze', () => {
  const a = createQualityGate({ session, review, assertionDecision: clear });
  const b = createQualityGate({ session, review, assertionDecision: clear });
  assert(a.gateId === b.gateId && a.digest === b.digest, 'non-deterministic gate');
  assert(a.status === 'blocked' && Object.isFrozen(a), 'initial state or freeze invalid');
  return `gateId=${a.gateId} digest=${a.digest.slice(0, 16)}...`;
});

await check('P3', 'strict three-check order and replay consistency', () => {
  let g = createQualityGate({ session, review, assertionDecision: clear });
  assert(codeOf(() => evaluateCheck(g, {
    check: 'controlled-retest', actor, outcome: 'passed', summary: 'skip', evidenceRefs: [],
  })) === 'QUALITY_GATE_STATE_INVALID', 'out-of-order check accepted');
  const digests = [];
  for (const c of QUALITY_GATE_CHECKS) {
    g = runQualityGate(g, { actor, runners });
    digests.push(g.checks.at(-1).check);
  }
  assert(g.status === 'passed' && g.handoff.mergeAction === 'human-only; not performed', 'bad final state');
  assert(replayChecks(g.checks, g.digest).digest === g.digest, 'replay mismatch');
  return `checks=${digests.join('->')} handoff=${g.handoff.mergeAction}`;
});

await check('P4', 'missing runner refuses instead of silent pass', () => {
  const g = createQualityGate({ session, review, assertionDecision: clear });
  assert(codeOf(() => runQualityGate(g, { actor, runners: {} })) === 'QUALITY_GATE_STEP_UNAVAILABLE',
    'missing runner silently passed');
  assert(g.checks.length === 0, 'check chain mutated on refusal');
  return 'missing runner = QUALITY_GATE_STEP_UNAVAILABLE';
});

await check('P5', 'runner failure blocks downstream', () => {
  let g = createQualityGate({ session, review, assertionDecision: clear });
  let calls = 0;
  const failing = { lint: () => { calls += 1; return { outcome: 'failed', summary: 'lint failed', evidenceRefs: [] }; },
    typecheck: () => { calls += 1; return { outcome: 'passed', summary: 'unexpected', evidenceRefs: [] }; } };
  g = runQualityGate(g, { actor, runners: failing });
  assert(g.status === 'failed' && calls === 1, 'downstream runner was invoked');
  assert(codeOf(() => runQualityGate(g, { actor, runners: failing })) === 'QUALITY_GATE_STATE_INVALID',
    'failed gate accepted another check');
  return 'status=failed downstream=0';
});

await check('P6', 'missing or weakened assertionDecision blocks the gate', () => {
  const missing = createQualityGate({ session, review });
  assert(codeOf(() => runQualityGate(missing, { actor, runners })) === 'QUALITY_GATE_ASSERTION_DECISION_REQUIRED',
    'missing decision was treated as clear');
  const weak = createQualityGate({ session, review, assertionDecision: weakened });
  assert(weak.status === 'blocked', 'weakened gate not blocked');
  assert(codeOf(() => runQualityGate(weak, { actor, runners })) === 'QUALITY_GATE_ASSERTION_WEAKENED',
    'weakened decision ran checks');
  return 'missing=DECISION_REQUIRED weakened=WEAKENED';
});

await check('P7', 'reviewDigest binding rejects swapped review', () => {
  const other = { ...reviewBody, summary: { files: 1 } };
  const swapped = { ...other, digest: reviewDigest(other) };
  assert(codeOf(() => createQualityGate({ session, review: swapped, assertionDecision: clear }))
    === 'QUALITY_GATE_REVIEW_DIGEST_MISMATCH', 'swapped review accepted');
  return 'swapped review = QUALITY_GATE_REVIEW_DIGEST_MISMATCH';
});

await check('P8', 'forcePass/merge/commitCandidate and HTTP 403 entries', async () => {
  assert(codeOf(() => forcePass()) === 'QUALITY_GATE_MERGE_FORBIDDEN', 'forcePass allowed');
  assert(codeOf(() => merge()) === 'QUALITY_GATE_MERGE_FORBIDDEN', 'merge allowed');
  assert(codeOf(() => commitCandidate()) === 'QUALITY_GATE_MERGE_FORBIDDEN', 'commitCandidate allowed');
  const handler = createQualityGateHandler();
  const listeners = new Map();
  const req = { method: 'POST', url: '/api/quality-gate/merge', on(e, fn) { listeners.set(e, fn); return req; }, resume() { return req; } };
  const res = { status: 0, payload: '', writeHead(s) { res.status = s; }, end(t) { res.payload = t; } };
  const handled = await handler(req, res);
  assert(handled && res.status === 403 && res.payload === '{"error":"QUALITY_GATE_MERGE_FORBIDDEN"}',
    'HTTP merge route not 403');
  return 'core=FORBIDDEN http=403';
});

const passed = results.filter(Boolean).length;
console.log(`PROBE pass: ${passed} / ${results.length}`);
if (passed !== results.length) process.exitCode = 1;
