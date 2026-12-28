/**
 * ATS-409 ｜ 生成脚本质量门聚合状态机（ai-quality-gate/v1，纯内存）。
 *
 * 三项必需关卡严格顺序；审批与审查 digest 双重绑定；断言守卫前置；
 * 只有注入 runner 实际运行返回 outcome='passed' 才记为通过；主工作区零写入。
 */
import {
  QUALITY_GATE_APPROVAL_CONTRACT,
  QUALITY_GATE_APPROVED_STATES,
  QUALITY_GATE_ASSERTION_CONTRACT,
  QUALITY_GATE_ASSERTION_DECISION_REQUIRED,
  QUALITY_GATE_ASSERTION_WEAKENED,
  QUALITY_GATE_CHAIN_INVALID,
  QUALITY_GATE_CHECKS,
  QUALITY_GATE_CONTRACT_VERSION,
  QUALITY_GATE_EVIDENCE_INVALID,
  QUALITY_GATE_GENESIS_PREV_DIGEST,
  QUALITY_GATE_HANDOFF_ACTION,
  QUALITY_GATE_MERGE_FORBIDDEN,
  QUALITY_GATE_NOT_APPROVED,
  QUALITY_GATE_OUTCOMES,
  QUALITY_GATE_REQUEST_INVALID,
  QUALITY_GATE_REVIEW_CONTRACT,
  QUALITY_GATE_REVIEW_DIGEST_MISMATCH,
  QUALITY_GATE_REVIEW_INVALID,
  QUALITY_GATE_SESSION_INVALID,
  QUALITY_GATE_STATE_INVALID,
  QUALITY_GATE_STEP_UNAVAILABLE,
  canonicalJson,
  deepFreeze,
  fail,
  hasAbsolutePathShape,
  isHex64,
  isPlainObject,
  isSafeText,
  isSessionId,
  sha256Hex,
} from './contract.mjs';

export {
  QUALITY_GATE_APPROVAL_CONTRACT, QUALITY_GATE_APPROVED_STATES,
  QUALITY_GATE_ASSERTION_CONTRACT, QUALITY_GATE_CHECKS, QUALITY_GATE_CONTRACT_VERSION,
  QUALITY_GATE_ERROR_CODES, QUALITY_GATE_EVIDENCE_INVALID,
  QUALITY_GATE_GENESIS_PREV_DIGEST, QUALITY_GATE_HANDOFF_ACTION,
  QUALITY_GATE_MERGE_FORBIDDEN, QUALITY_GATE_OUTCOMES, QUALITY_GATE_REVIEW_CONTRACT,
  QUALITY_GATE_STEP_UNAVAILABLE, canonicalJson, describeQualityGateContract,
  hasAbsolutePathShape, isSafeText, sha256Hex,
} from './contract.mjs';

const ACTOR_KINDS = Object.freeze(['human', 'ai', 'runner', 'system']);
const EVIDENCE_SOURCES = Object.freeze([
  'ats406-result', 'ats407-review', 'approval-loop', 'quality-gate',
  'runner:lint', 'runner:typecheck', 'runner:controlled-retest',
]);
const EVIDENCE_KEYS = ['kind', 'label', 'source', 'value'];
const CHECK_KEYS = [
  'actor', 'check', 'checkDigest', 'evidenceRefs', 'genesis',
  'outcome', 'prevCheckDigest', 'seq', 'summary',
];
const KIND = /^[a-z0-9][a-z0-9._:-]{0,40}$/;
const CHECK_KEY = /^[A-Za-z0-9_.-]{1,60}$/;

/** 与 ATS-407 reviewDigest(review) 同口径：sha256(canonicalJson(reviewWithoutDigest))。 */
export function reviewDigest(reviewWithoutDigest) {
  return sha256Hex(canonicalJson(reviewWithoutDigest));
}

function assertSafeText(value, label, maxLength = 500) {
  if (!isSafeText(value, maxLength)) {
    fail('QUALITY_GATE_EVIDENCE_INVALID',
      `${label} contains an unsafe absolute path, external link or control character`);
  }
  return value;
}

function normalizeActor(actor) {
  if (!isPlainObject(actor) || !ACTOR_KINDS.includes(actor.kind)) {
    fail('QUALITY_GATE_REQUEST_INVALID', 'actor must be an object with a supported kind');
  }
  assertSafeText(actor.id, 'actor.id', 200);
  return Object.freeze({ kind: actor.kind, id: actor.id });
}

export function validateEvidenceRefs(refs) {
  if (!Array.isArray(refs)) {
    fail('QUALITY_GATE_EVIDENCE_INVALID', 'evidenceRefs must be an array');
  }
  if (refs.length > 64) {
    fail('QUALITY_GATE_EVIDENCE_INVALID', 'evidenceRefs exceeds the maximum count');
  }
  const normalized = refs.map((ref, i) => {
    if (!isPlainObject(ref)) {
      fail('QUALITY_GATE_EVIDENCE_INVALID', `evidenceRefs[${i}] must be an object`);
    }
    const keys = Object.keys(ref).sort();
    if (keys.length !== EVIDENCE_KEYS.length || keys.some((k, j) => k !== EVIDENCE_KEYS[j])) {
      fail('QUALITY_GATE_EVIDENCE_INVALID', `evidenceRefs[${i}] must have exact keys kind,label,value,source`);
    }
    if (typeof ref.kind !== 'string' || !KIND.test(ref.kind)) {
      fail('QUALITY_GATE_EVIDENCE_INVALID', `evidenceRefs[${i}].kind is invalid`);
    }
    if (!EVIDENCE_SOURCES.includes(ref.source)) {
      fail('QUALITY_GATE_EVIDENCE_INVALID', `evidenceRefs[${i}].source is not allowed`);
    }
    assertSafeText(ref.label, `evidenceRefs[${i}].label`, 120);
    assertSafeText(ref.value, `evidenceRefs[${i}].value`, 300);
    if (hasAbsolutePathShape(ref.value) || ref.value.includes('..') || ref.value.includes('\\')) {
      fail('QUALITY_GATE_EVIDENCE_INVALID', `evidenceRefs[${i}].value is unsafe`);
    }
    return Object.freeze({
      kind: ref.kind, label: ref.label, value: ref.value, source: ref.source,
    });
  });
  return deepFreeze(Object.freeze(normalized));
}

function validateChecksMap(checks) {
  if (checks === undefined) return undefined;
  if (!isPlainObject(checks)) {
    fail('QUALITY_GATE_EVIDENCE_INVALID', 'checks must be a plain object');
  }
  const entries = Object.entries(checks);
  if (entries.length > 32) {
    fail('QUALITY_GATE_EVIDENCE_INVALID', 'checks exceeds the maximum count');
  }
  const out = {};
  for (const [key, value] of entries) {
    if (!CHECK_KEY.test(key)) {
      fail('QUALITY_GATE_EVIDENCE_INVALID', 'checks key is invalid');
    }
    if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) {
      out[key] = value;
    } else if (typeof value === 'string') {
      assertSafeText(value, `checks.${key}`, 200);
      out[key] = value;
    } else {
      fail('QUALITY_GATE_EVIDENCE_INVALID', `checks.${key} has an unsupported type`);
    }
  }
  return deepFreeze(out);
}

/** 从 ATS-408 session 自校验事件链、状态与摘要（纯内存、不依赖上游实现）。 */
function validateSession(session) {
  if (!isPlainObject(session) || session.contract !== QUALITY_GATE_APPROVAL_CONTRACT
    || !isSessionId(session.sessionId) || !isHex64(session.reviewDigest)
    || !isHex64(session.digest) || !Array.isArray(session.events)
    || session.events.length === 0) {
    fail('QUALITY_GATE_SESSION_INVALID', 'session must be a valid ai-approval-loop/v1 session');
  }
  // Mutation anchor (M6): the reviewDigest binding and approved state gate are load-bearing.
  if (!QUALITY_GATE_APPROVED_STATES.includes(session.state)) {
    if (session.state === 'closed') {
      fail('QUALITY_GATE_SESSION_INVALID',
        'a closed approval session is not eligible for a quality gate');
    }
    fail('QUALITY_GATE_NOT_APPROVED',
      'quality gate requires an approved, non-closed ATS-408 session');
  }
  let prev = QUALITY_GATE_GENESIS_PREV_DIGEST;
  let state = null;
  for (let i = 0; i < session.events.length; i += 1) {
    const event = session.events[i];
    if (!isPlainObject(event) || event.seq !== i + 1
      || event.prevEventDigest !== prev || !isHex64(event.eventDigest)
      || event.reviewDigest !== session.reviewDigest || event.from !== state
      || typeof event.to !== 'string') {
      fail('QUALITY_GATE_SESSION_INVALID', 'session event chain is invalid');
    }
    const { eventDigest, ...withoutDigest } = event;
    if (eventDigest !== sha256Hex(canonicalJson(withoutDigest))) {
      fail('QUALITY_GATE_SESSION_INVALID', 'session event digest does not recompute');
    }
    state = event.to;
    prev = eventDigest;
  }
  if (state !== session.state) {
    fail('QUALITY_GATE_SESSION_INVALID', 'session state disagrees with its event chain');
  }
  const { digest, ...withoutDigest } = session;
  if (digest !== sha256Hex(canonicalJson(withoutDigest))) {
    fail('QUALITY_GATE_SESSION_INVALID', 'session digest does not recompute');
  }
  return session;
}

function validateReview(review) {
  if (!isPlainObject(review) || review.contract !== QUALITY_GATE_REVIEW_CONTRACT
    || review.defaultDisposition !== 'not-adopted'
    || !isHex64(review.digest)) {
    fail('QUALITY_GATE_REVIEW_INVALID', 'review must be a valid ai-diff-review/v1 review');
  }
  if (hasAbsolutePathShape(JSON.stringify(review))) {
    fail('QUALITY_GATE_REVIEW_INVALID', 'review must not contain absolute paths or external links');
  }
  const { digest, ...withoutDigest } = review;
  // Mutation anchor (M6): ATS-407 reviewDigest must be recomputed and bound to session.reviewDigest.
  const recomputed = reviewDigest(withoutDigest);
  if (digest !== recomputed) {
    fail('QUALITY_GATE_REVIEW_INVALID', 'review.digest does not recompute from review content');
  }
  return recomputed;
}

function decisionRequiredGuard() {
  return deepFreeze({
    contract: QUALITY_GATE_ASSERTION_CONTRACT,
    status: 'decision-required',
    verdict: QUALITY_GATE_ASSERTION_DECISION_REQUIRED,
    weakened: null,
    requiresHighRiskReview: null,
    digest: null,
  });
}

function resolveAssertionGuard(decision) {
  // Mutation anchor (M4): a missing decision must never be treated as "not weakened".
  if (decision === undefined || decision === null) return decisionRequiredGuard();
  if (!isPlainObject(decision) || decision.contract !== QUALITY_GATE_ASSERTION_CONTRACT
    || typeof decision.weakened !== 'boolean'
    || typeof decision.requiresHighRiskReview !== 'boolean'
    || !isHex64(decision.digest)
    || hasAbsolutePathShape(JSON.stringify(decision))) {
    fail('QUALITY_GATE_REQUEST_INVALID',
      'assertionDecision must be a valid ai-assertion-guard/v1 decision');
  }
  // Mutation anchor (M5): any weakening or high-risk review requirement blocks the gate.
  if (decision.weakened === true || decision.requiresHighRiskReview === true) {
    return deepFreeze({
      contract: QUALITY_GATE_ASSERTION_CONTRACT,
      status: 'weakened',
      verdict: QUALITY_GATE_ASSERTION_WEAKENED,
      weakened: true,
      requiresHighRiskReview: decision.requiresHighRiskReview,
      digest: decision.digest,
    });
  }
  return deepFreeze({
    contract: QUALITY_GATE_ASSERTION_CONTRACT,
    status: 'clear',
    verdict: null,
    weakened: false,
    requiresHighRiskReview: false,
    digest: decision.digest,
  });
}

function genesisPayloadOf(sessionId, sessionReviewDigest) {
  return deepFreeze({
    contract: QUALITY_GATE_CONTRACT_VERSION,
    sessionId,
    sessionReviewDigest,
    checks: QUALITY_GATE_CHECKS,
  });
}

function gateIdOf(genesisPayload) {
  return `qg_${sha256Hex(canonicalJson(genesisPayload)).slice(0, 24)}`;
}

function validateGenesis(genesis) {
  if (!isPlainObject(genesis)
    || genesis.contract !== QUALITY_GATE_CONTRACT_VERSION
    || !isSessionId(genesis.sessionId) || !isHex64(genesis.sessionReviewDigest)
    || !Array.isArray(genesis.checks)
    || canonicalJson(genesis.checks) !== canonicalJson(QUALITY_GATE_CHECKS)
    || !isPlainObject(genesis.assertionGuard)
    || genesis.assertionGuard.contract !== QUALITY_GATE_ASSERTION_CONTRACT
    || !['clear', 'weakened', 'decision-required'].includes(genesis.assertionGuard.status)
    || (genesis.assertionGuard.digest !== null && !isHex64(genesis.assertionGuard.digest))
    || hasAbsolutePathShape(JSON.stringify(genesis))) {
    fail('QUALITY_GATE_CHAIN_INVALID', 'check chain genesis is invalid');
  }
  return genesis;
}

function checkDigestOf(checkWithoutDigest) {
  return sha256Hex(canonicalJson(checkWithoutDigest));
}

function gateDigestOf(gateWithoutDigest) {
  // Mutation anchor (M10): gate.digest must cover sessionReviewDigest, checks and assertionGuard.
  return sha256Hex(canonicalJson(gateWithoutDigest));
}

function handoffOf(genesis, gateId, checkCount) {
  return deepFreeze({
    mergeAction: QUALITY_GATE_HANDOFF_ACTION,
    reason: 'all three checks passed and assertion guard clear; human-only handoff, no merge performed',
    reviewDigest: genesis.sessionReviewDigest,
    gateId,
    checkCount,
    assertionDigest: genesis.assertionGuard.digest,
  });
}

function buildGate(genesis, checks, status) {
  const payload = genesisPayloadOf(genesis.sessionId, genesis.sessionReviewDigest);
  const gateWithoutDigest = {
    contract: QUALITY_GATE_CONTRACT_VERSION,
    gateId: gateIdOf(payload),
    status,
    sessionId: genesis.sessionId,
    sessionReviewDigest: genesis.sessionReviewDigest,
    assertionGuard: genesis.assertionGuard,
    checks: deepFreeze([...checks]),
    ...(status === 'passed' ? { handoff: handoffOf(genesis, gateIdOf(payload), checks.length) } : {}),
  };
  return deepFreeze({ ...gateWithoutDigest, digest: gateDigestOf(gateWithoutDigest) });
}

/**
 * 创建确定性质量门（无时钟、无随机），初始 status='blocked'。
 * @param {{session:object, review:object, assertionDecision?:object}} options
 */
export function createQualityGate(options = {}) {
  if (!isPlainObject(options)) {
    fail('QUALITY_GATE_REQUEST_INVALID', 'createQualityGate requires an options object');
  }
  const session = validateSession(options.session);
  const recomputed = validateReview(options.review);
  if (recomputed !== session.reviewDigest) {
    // Mutation anchor (M6): a swapped review invalidates the gate.
    fail('QUALITY_GATE_REVIEW_DIGEST_MISMATCH',
      'review.digest does not match session.reviewDigest');
  }
  const assertionGuard = resolveAssertionGuard(options.assertionDecision);
  const genesis = deepFreeze({
    ...genesisPayloadOf(session.sessionId, session.reviewDigest),
    assertionGuard,
  });
  return buildGate(genesis, [], 'blocked');
}

/**
 * 重放 check 链并复算唯一 gate 状态与摘要；任何篡改抛
 * QUALITY_GATE_CHAIN_INVALID 或 QUALITY_GATE_STATE_INVALID。
 */
export function replayChecks(checks, expectedDigest) {
  if (!Array.isArray(checks) || checks.length === 0) {
    fail('QUALITY_GATE_CHAIN_INVALID', 'check chain must be a non-empty array');
  }
  if (checks.length > QUALITY_GATE_CHECKS.length) {
    fail('QUALITY_GATE_STATE_INVALID', 'check chain exceeds the required checks');
  }
  let genesis = null;
  let prev = QUALITY_GATE_GENESIS_PREV_DIGEST;
  let terminated = false;
  let status = 'blocked';
  const replayed = [];
  for (let i = 0; i < checks.length; i += 1) {
    const check = checks[i];
    if (!isPlainObject(check)) {
      fail('QUALITY_GATE_CHAIN_INVALID', `checks[${i}] must be an object`);
    }
    const keys = Object.keys(check).sort();
    if (keys.length !== CHECK_KEYS.length || keys.some((k, j) => k !== CHECK_KEYS[j])) {
      fail('QUALITY_GATE_CHAIN_INVALID', `checks[${i}] has unexpected keys`);
    }
    const { checkDigest, ...withoutDigest } = check;
    if (!isHex64(checkDigest) || checkDigest !== checkDigestOf(withoutDigest)) {
      fail('QUALITY_GATE_CHAIN_INVALID', `checks[${i}].checkDigest does not recompute`);
    }
    // Mutation anchor (M7): chain links, order, state derivation and digest are load-bearing.
    if (check.prevCheckDigest !== prev || check.seq !== i + 1
      || check.check !== QUALITY_GATE_CHECKS[i]) {
      fail('QUALITY_GATE_CHAIN_INVALID', `checks[${i}] breaks the chain or check order`);
    }
    if (terminated) {
      fail('QUALITY_GATE_STATE_INVALID', 'no downstream check may start after a non-passed outcome');
    }
    if (genesis === null) {
      genesis = validateGenesis(check.genesis);
    } else if (canonicalJson(check.genesis) !== canonicalJson(genesis)) {
      fail('QUALITY_GATE_CHAIN_INVALID', 'genesis disagrees across the check chain');
    }
    if (!QUALITY_GATE_OUTCOMES.includes(check.outcome)) {
      fail('QUALITY_GATE_STATE_INVALID', `checks[${i}].outcome is invalid`);
    }
    normalizeActor(check.actor);
    assertSafeText(check.summary, `checks[${i}].summary`, 500);
    validateEvidenceRefs(check.evidenceRefs);
    if (check.genesis.sessionId !== genesis.sessionId
      || check.genesis.sessionReviewDigest !== genesis.sessionReviewDigest) {
      fail('QUALITY_GATE_CHAIN_INVALID', `checks[${i}] disagrees with the genesis`);
    }
    if (check.outcome === 'failed') status = 'failed';
    else if (check.outcome === 'blocked') status = 'blocked';
    else if (i === QUALITY_GATE_CHECKS.length - 1) status = 'passed';
    else status = 'blocked';
    if (check.outcome !== 'passed') terminated = true;
    prev = checkDigest;
    replayed.push(Object.freeze({ ...check }));
  }
  const gate = buildGate(genesis, replayed, status);
  if (expectedDigest !== undefined && (expectedDigest !== gate.digest
    || !isHex64(expectedDigest))) {
    fail('QUALITY_GATE_CHAIN_INVALID', 'check chain digest does not match the expected digest');
  }
  return { gate, digest: gate.digest };
}

function assertGateIntegrity(gate) {
  if (!isPlainObject(gate) || !isHex64(gate.digest)) {
    fail('QUALITY_GATE_CHAIN_INVALID', 'gate must be an object with a recomputable digest');
  }
  if (!Array.isArray(gate.checks)) {
    fail('QUALITY_GATE_CHAIN_INVALID', 'gate.checks must be an array');
  }
  if (gate.checks.length === 0) {
    if (!isPlainObject(gate.assertionGuard)) {
      fail('QUALITY_GATE_CHAIN_INVALID', 'gate.assertionGuard is missing');
    }
    const origin = buildGate(validateGenesis({
      ...genesisPayloadOf(gate.sessionId, gate.sessionReviewDigest),
      assertionGuard: gate.assertionGuard,
    }), [], 'blocked');
    if (origin.digest !== gate.digest || canonicalJson(origin) !== canonicalJson(gate)) {
      fail('QUALITY_GATE_CHAIN_INVALID', 'gate digest or genesis does not recompute');
    }
    return gate;
  }
  const { gate: replayed } = replayChecks(gate.checks, gate.digest);
  if (canonicalJson(replayed) !== canonicalJson(gate)) {
    fail('QUALITY_GATE_CHAIN_INVALID', 'gate state disagrees with its replayed check chain');
  }
  return gate;
}

function assertGuardClear(gate) {
  if (gate.assertionGuard.status !== 'clear') {
    // Mutation anchors (M4/M5): both missing and weakened decisions block all checks.
    fail(gate.assertionGuard.verdict, 'assertion guard has not cleared this quality gate');
  }
}

function assertEligible(gate) {
  if (gate.status !== 'blocked') {
    fail('QUALITY_GATE_STATE_INVALID', `quality gate is ${gate.status}; no further checks allowed`);
  }
}

/**
 * 追加一条关卡结果（链上写入，冻结返回）；顺序与结果由调用方按 runner 实测传入。
 */
export function evaluateCheck(gate, options = {}) {
  const current = assertGateIntegrity(gate);
  assertGuardClear(current);
  assertEligible(current);
  if (!isPlainObject(options)) {
    fail('QUALITY_GATE_REQUEST_INVALID', 'evaluateCheck requires an options object');
  }
  const expected = QUALITY_GATE_CHECKS[current.checks.length];
  // Mutation anchor (M1): strict check order is load-bearing.
  if (options.check !== expected) {
    fail('QUALITY_GATE_STATE_INVALID', `check must be ${expected}`,
      { check: options.check, expected });
  }
  if (!QUALITY_GATE_OUTCOMES.includes(options.outcome)) {
    fail('QUALITY_GATE_STATE_INVALID', 'outcome must be passed, failed or blocked');
  }
  const actor = normalizeActor(options.actor);
  assertSafeText(options.summary, 'summary', 500);
  const evidenceRefs = validateEvidenceRefs(options.evidenceRefs);
  const genesis = deepFreeze({
    ...genesisPayloadOf(current.sessionId, current.sessionReviewDigest),
    assertionGuard: current.assertionGuard,
  });
  const checkWithoutDigest = {
    seq: current.checks.length + 1,
    check: options.check,
    actor,
    outcome: options.outcome,
    summary: options.summary,
    evidenceRefs,
    genesis,
    prevCheckDigest: current.checks.length === 0
      ? QUALITY_GATE_GENESIS_PREV_DIGEST
      : current.checks.at(-1).checkDigest,
  };
  const check = deepFreeze({ ...checkWithoutDigest, checkDigest: checkDigestOf(checkWithoutDigest) });
  // Mutation anchor (M3): a failed or blocked outcome must never advance to the next check.
  const status = options.outcome === 'passed'
    ? (check.seq === QUALITY_GATE_CHECKS.length ? 'passed' : 'blocked')
    : (options.outcome === 'failed' ? 'failed' : 'blocked');
  return buildGate(genesis, [...current.checks, check], status);
}

/**
 * 执行下一项待跑关卡；只使用注入 runners[check] 的实际结果。
 * 重复调用直至 status='passed' 或被阻断。
 */
export function runQualityGate(gate, options = {}) {
  const current = assertGateIntegrity(gate);
  if (!isPlainObject(options)) {
    fail('QUALITY_GATE_REQUEST_INVALID', 'runQualityGate requires an options object');
  }
  if (options.assertionDecision !== undefined) {
    const veto = resolveAssertionGuard(options.assertionDecision);
    if (veto.status === 'weakened') fail(veto.verdict, 'assertion guard vetoed this run');
  }
  assertGuardClear(current);
  assertEligible(current);
  const actor = normalizeActor(options.actor);
  const next = QUALITY_GATE_CHECKS[current.checks.length];
  const runners = options.runners;
  const runner = isPlainObject(runners) ? runners[next] : undefined;
  // Mutation anchor (M2): a missing runner must never be treated as a silent pass.
  if (typeof runner !== 'function') {
    fail('QUALITY_GATE_STEP_UNAVAILABLE', `no runner injected for check ${next}`, { check: next });
  }
  let raw;
  try {
    raw = runner({
      gateId: current.gateId,
      check: next,
      actor,
      reviewDigest: current.sessionReviewDigest,
      state: current.status,
    });
  } catch {
    // Never leak an internal message or stack fragment (may contain absolute paths).
    fail('QUALITY_GATE_STEP_UNAVAILABLE', `runner threw for check ${next}`, { check: next });
  }
  if (!isPlainObject(raw) || !QUALITY_GATE_OUTCOMES.includes(raw.outcome)) {
    fail('QUALITY_GATE_STEP_UNAVAILABLE',
      `runner for ${next} must return an outcome in ${QUALITY_GATE_OUTCOMES.join(', ')}`,
      { check: next });
  }
  // outcome is driven solely by the actual runner result; there is no assumed pass.
  return evaluateCheck(current, {
    check: next,
    actor,
    outcome: raw.outcome,
    summary: raw.summary ?? `runner ${next} returned ${raw.outcome}`,
    evidenceRefs: raw.evidenceRefs,
  });
}

/** 以下落地入口恒拒（ATS-210 / W7 §1 硬约束延续）。 */
export function forcePass() {
  // Mutation anchor (M8): this refusal is load-bearing.
  fail('QUALITY_GATE_MERGE_FORBIDDEN',
    'force-passing a quality gate is forbidden; human-only handoff');
}

export function merge() {
  // Mutation anchor (M9): this refusal is load-bearing.
  fail('QUALITY_GATE_MERGE_FORBIDDEN',
    'automatic merge into the main workspace is forbidden; human-only handoff');
}

export function commitCandidate() {
  fail('QUALITY_GATE_MERGE_FORBIDDEN',
    'committing a candidate is forbidden; human-only handoff');
}
