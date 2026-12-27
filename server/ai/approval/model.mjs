/**
 * ATS-408 ｜ 人工审批状态机与注入式步骤执行（ai-approval-loop/v1，纯内存）。
 *
 * 审批权只属于人；事件链防篡改；主工作区零写入。
 * 步骤的实际执行由调用方注入 runner（本模块不运行任何外部命令）。
 */
import {
  APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN,
  APPROVAL_LOOP_CONTRACT_VERSION,
  APPROVAL_LOOP_DEFAULT_DISPOSITION,
  APPROVAL_LOOP_GENESIS_PREV_DIGEST,
  APPROVAL_LOOP_HANDOFF_ACTION,
  APPROVAL_LOOP_NOT_APPROVED,
  APPROVAL_LOOP_REQUEST_INVALID,
  APPROVAL_LOOP_REVIEW_CONTRACT,
  APPROVAL_LOOP_REVIEW_DIGEST_MISMATCH,
  APPROVAL_LOOP_REVIEW_INVALID,
  APPROVAL_LOOP_STEPS,
  canonicalJson,
  deepFreeze,
  fail,
  hasAbsolutePathShape,
  isHex64,
  isPlainObject,
  normalizeActorId,
  sha256Hex,
} from './contract.mjs';
import { assertSafeText, validateReason, validateStepResult } from './evidence.mjs';
import {
  assertSessionIntegrity, commitEvent, eventDigestOf, finalizeSession,
  replayEvents, sessionIdOfGenesisPayload, validateActor,
} from './events.mjs';

export {
  ACTOR_KINDS, APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN, APPROVAL_LOOP_CONTRACT_VERSION,
  APPROVAL_LOOP_DEFAULT_DISPOSITION, APPROVAL_LOOP_ERROR_CODES,
  APPROVAL_LOOP_EVIDENCE_INVALID, APPROVAL_LOOP_EVENT_CHAIN_INVALID,
  APPROVAL_LOOP_GENESIS_PREV_DIGEST, APPROVAL_LOOP_HANDOFF_ACTION,
  APPROVAL_LOOP_REVIEW_CONTRACT, APPROVAL_LOOP_STATES, APPROVAL_LOOP_STEPS,
  APPROVAL_LOOP_TERMINAL_STATES, APPROVAL_LOOP_TRANSITIONS,
  canonicalJson, describeApprovalLoopContract, isSafeText, sha256Hex,
} from './contract.mjs';
export { eventDigestOf, replayEvents, assertSessionIntegrity } from './events.mjs';
export { validateEvidenceRefs, validateStepResult } from './evidence.mjs';

const PASS_STATE = Object.freeze({
  typecheck: 'typecheck-passed',
  'test-run': 'test-passed',
  'git-review': 'closed',
});
const FAIL_STATE = Object.freeze({
  typecheck: 'typecheck-failed',
  'test-run': 'test-failed',
  'git-review': 'git-review-blocked',
});
const START_STATE = Object.freeze({
  typecheck: 'approved',
  'test-run': 'typecheck-passed',
  'git-review': 'test-passed',
});
const RUNNING_STATE = Object.freeze({
  typecheck: 'typecheck-running',
  'test-run': 'test-running',
  'git-review': 'git-review-running',
});
const OUTCOMES = new Set(['passed', 'failed', 'blocked']);

/** 与 ATS-407 reviewDigest(review) 同口径：sha256(canonicalJson(reviewWithoutDigest))。 */
export function reviewDigest(reviewWithoutDigest) {
  return sha256Hex(canonicalJson(reviewWithoutDigest));
}

function validateReview(review) {
  if (!isPlainObject(review)
    || review.contract !== APPROVAL_LOOP_REVIEW_CONTRACT
    || review.defaultDisposition !== APPROVAL_LOOP_DEFAULT_DISPOSITION
    || review.adoptionPolicy !== 'human-only; no apply, merge, commit or execution'
    || !isHex64(review.digest)) {
    fail('APPROVAL_LOOP_REVIEW_INVALID', 'review must be a valid ai-diff-review/v1 review');
  }
  if (hasAbsolutePathShape(JSON.stringify(review))) {
    fail('APPROVAL_LOOP_REVIEW_INVALID', 'review must not contain absolute paths or external links');
  }
  const { digest, ...withoutDigest } = review;
  // Mutation anchor (M3): the review digest must be recomputed and bound.
  const recomputed = reviewDigest(withoutDigest);
  if (digest !== recomputed) {
    fail('APPROVAL_LOOP_REVIEW_INVALID', 'review.digest does not recompute from review content');
  }
  return recomputed;
}

function validateApprovers(approvers) {
  if (!Array.isArray(approvers) || approvers.length === 0 || approvers.length > 64) {
    fail('APPROVAL_LOOP_REQUEST_INVALID', 'approvers must be a non-empty human allowlist');
  }
  const normalized = approvers.map(normalizeActorId);
  if (normalized.some((id) => !id)) {
    fail('APPROVAL_LOOP_REQUEST_INVALID', 'every approver must be a non-empty string');
  }
  return deepFreeze(Object.freeze([...new Set(normalized)].sort()));
}

function resolveApprover(approver, session) {
  let id;
  if (typeof approver === 'string') {
    id = approver;
  } else if (isPlainObject(approver)) {
    // Mutation anchor (M1/M2): non-human approvers are always refused.
    if (approver.kind !== 'human') {
      fail('APPROVAL_LOOP_AI_APPROVAL_FORBIDDEN', 'only human actors may approve, reject or revoke');
    }
    id = approver.id;
  } else {
    fail('APPROVAL_LOOP_APPROVER_INVALID', 'approver must be a human id or a human actor object');
  }
  const normalized = normalizeActorId(id);
  if (!normalized) {
    fail('APPROVAL_LOOP_APPROVER_INVALID', 'approver id must be a non-empty string');
  }
  // Mutation anchor (M1): normalized approver must never equal producedBy.
  if (normalized === session.producedBy) {
    fail('APPROVAL_LOOP_SELF_APPROVAL_FORBIDDEN', 'the producer may not approve their own candidate');
  }
  if (!session.approvers.includes(normalized)) {
    fail('APPROVAL_LOOP_APPROVER_INVALID', 'approver is not in the human allowlist');
  }
  return Object.freeze({ kind: 'human', id: normalized });
}

function assertStepAllowed(session, step, expectedState, errorCode) {
  if (session.state === 'pending-approval' || session.state === 'rejected'
    || session.state === 'revoked') {
    fail('APPROVAL_LOOP_NOT_APPROVED', 'no step may run before a valid human approval');
  }
  // Mutation anchor (M4/M7/M8): downstream steps require the exact predecessor state.
  if (session.state !== expectedState) {
    fail(errorCode, `step ${step} is not allowed in state ${session.state}`,
      { step, state: session.state, expected: expectedState });
  }
}

/**
 * 创建确定性审批会话（无时钟、无随机），并写入创世事件 seq=1。
 * @param {{review:object, approvers:string[], producedBy:string}} options
 */
export function createApprovalSession(options = {}) {
  if (!isPlainObject(options)) {
    fail('APPROVAL_LOOP_REQUEST_INVALID', 'createApprovalSession requires an options object');
  }
  const producedBy = normalizeActorId(options.producedBy);
  if (!producedBy) {
    fail('APPROVAL_LOOP_REQUEST_INVALID', 'producedBy must be a non-empty string');
  }
  const approvers = validateApprovers(options.approvers);
  const boundDigest = validateReview(options.review);
  const genesisPayload = {
    contract: APPROVAL_LOOP_CONTRACT_VERSION,
    reviewDigest: boundDigest,
    producedBy,
    approvers,
  };
  const sessionId = sessionIdOfGenesisPayload(genesisPayload);
  const eventWithoutDigest = {
    seq: 1,
    type: 'session-created',
    from: null,
    to: 'pending-approval',
    actor: Object.freeze({ kind: 'ai', id: producedBy }),
    reviewDigest: boundDigest,
    payload: deepFreeze({
      contract: APPROVAL_LOOP_CONTRACT_VERSION,
      sessionId,
      reviewContract: APPROVAL_LOOP_REVIEW_CONTRACT,
      defaultDisposition: APPROVAL_LOOP_DEFAULT_DISPOSITION,
      reviewDigest: boundDigest,
      producedBy,
      approvers,
    }),
    prevEventDigest: APPROVAL_LOOP_GENESIS_PREV_DIGEST,
  };
  const event = deepFreeze({
    ...eventWithoutDigest,
    eventDigest: eventDigestOf(eventWithoutDigest),
  });
  return finalizeSession({
    contract: APPROVAL_LOOP_CONTRACT_VERSION,
    sessionId,
    state: 'pending-approval',
    reviewDigest: boundDigest,
    producedBy,
    approvers,
    events: deepFreeze([event]),
  });
}

/** 人工批准：白名单 + 非自批 + reviewDigest 绑定。 */
export function approveSession(session, options = {}) {
  const current = assertSessionIntegrity(session);
  if (!isPlainObject(options)) {
    fail('APPROVAL_LOOP_REQUEST_INVALID', 'approveSession requires an options object');
  }
  const actor = resolveApprover(options.approver, current);
  if (options.reviewDigest !== current.reviewDigest) {
    // Mutation anchor (M3): a mismatched reviewDigest must invalidate approval.
    fail('APPROVAL_LOOP_REVIEW_DIGEST_MISMATCH',
      'approval reviewDigest does not match the session review');
  }
  const reason = validateReason(options.reason);
  return commitEvent(current, {
    type: 'approval-granted',
    to: 'approved',
    actor,
    payload: { decision: 'approved', reviewDigest: current.reviewDigest, ...(reason ? { reason } : {}) },
  });
}

/** 人工驳回：pending-approval → rejected。 */
export function rejectSession(session, options = {}) {
  const current = assertSessionIntegrity(session);
  if (!isPlainObject(options)) {
    fail('APPROVAL_LOOP_REQUEST_INVALID', 'rejectSession requires an options object');
  }
  const actor = resolveApprover(options.approver, current);
  const reason = validateReason(options.reason);
  return commitEvent(current, {
    type: 'approval-rejected',
    to: 'rejected',
    actor,
    payload: { decision: 'rejected', ...(reason ? { reason } : {}) },
  });
}

/** 人工撤销：任一非终态 → revoked。 */
export function revokeSession(session, options = {}) {
  const current = assertSessionIntegrity(session);
  if (!isPlainObject(options)) {
    fail('APPROVAL_LOOP_REQUEST_INVALID', 'revokeSession requires an options object');
  }
  const actor = resolveApprover(options.approver, current);
  const reason = validateReason(options.reason);
  return commitEvent(current, {
    type: 'session-revoked',
    to: 'revoked',
    actor,
    payload: { decision: 'revoked', ...(reason ? { reason } : {}) },
  });
}

/** 审批后开始步骤并先留痕（异步执行前调用）。 */
export function startStep(session, options = {}) {
  const current = assertSessionIntegrity(session);
  if (!isPlainObject(options) || !APPROVAL_LOOP_STEPS.includes(options.step)) {
    fail('APPROVAL_LOOP_REQUEST_INVALID', `step must be one of ${APPROVAL_LOOP_STEPS.join(', ')}`);
  }
  const actor = validateActor(options.actor);
  assertStepAllowed(current, options.step, START_STATE[options.step], 'APPROVAL_LOOP_STATE_INVALID');
  return commitEvent(current, {
    type: 'step-started',
    to: RUNNING_STATE[options.step],
    actor,
    payload: { step: options.step, status: 'started' },
  });
}

/**
 * 结束步骤并追加结果事件；outcome 必须由注入 runner 的实际结果驱动。
 * 步骤结果只含 {ok, summary, evidenceRefs, checks?}。
 */
export function finishStep(session, options = {}) {
  const current = assertSessionIntegrity(session);
  if (!isPlainObject(options) || !APPROVAL_LOOP_STEPS.includes(options.step)) {
    fail('APPROVAL_LOOP_REQUEST_INVALID', `step must be one of ${APPROVAL_LOOP_STEPS.join(', ')}`);
  }
  const actor = validateActor(options.actor);
  assertStepAllowed(current, options.step, RUNNING_STATE[options.step], 'APPROVAL_LOOP_STATE_INVALID');
  if (!OUTCOMES.has(options.outcome)) {
    fail('APPROVAL_LOOP_REQUEST_INVALID', 'outcome must be passed, failed or blocked');
  }
  const result = validateStepResult({
    ok: options.outcome === 'passed',
    summary: options.summary,
    evidenceRefs: options.evidenceRefs,
    checks: options.checks,
  }, options.step);
  const passed = options.outcome === 'passed';
  const to = passed ? PASS_STATE[options.step] : FAIL_STATE[options.step];
  const type = passed ? 'step-passed'
    : (options.step === 'git-review' ? 'git-review-blocked' : 'step-failed');
  const payload = { step: options.step, result };
  if (to === 'closed') {
    // Mutation anchor (M10): closure never claims a merge was performed.
    payload.handoff = Object.freeze({
      mergeAction: APPROVAL_LOOP_HANDOFF_ACTION,
      reason: 'git-review passed; human-only handoff, no merge performed',
      reviewDigest: current.reviewDigest,
      eventCount: current.events.length + 1,
    });
    assertSafeText(payload.handoff.reason, 'handoff.reason', 300);
  }
  return commitEvent(current, { type, to, actor, payload });
}

/** 以下落地入口恒拒（ATS-210 硬约束延续）。 */
export function autoMerge() {
  // Mutation anchor (M9): this refusal is load-bearing.
  fail('APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN',
    'automatic merge into the main workspace is forbidden; human-only handoff');
}

export function applyToMain() {
  fail('APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN',
    'applying a candidate to the main workspace is forbidden; human-only handoff');
}

export function commitCandidate() {
  fail('APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN',
    'committing a candidate is forbidden; human-only handoff');
}
