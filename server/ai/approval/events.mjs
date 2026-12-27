/**
 * ATS-408 ｜ 防篡改事件链与重放（纯内存）。
 *
 * 每个事件：{seq,type,from,to,actor,reviewDigest,payload,prevEventDigest,eventDigest}
 * eventDigest = sha256(canonicalJson(eventWithoutDigest))；
 * replayEvents(events) 从创世事件重放，校验链、摘要、迁移与载荷，返回唯一 {session, digest}。
 */
import {
  ACTOR_KINDS,
  APPROVAL_LOOP_CONTRACT_VERSION,
  APPROVAL_LOOP_DEFAULT_DISPOSITION,
  APPROVAL_LOOP_EVENT_CHAIN_INVALID,
  APPROVAL_LOOP_GENESIS_PREV_DIGEST,
  APPROVAL_LOOP_HANDOFF_ACTION,
  APPROVAL_LOOP_REVIEW_CONTRACT,
  APPROVAL_LOOP_STATE_INVALID,
  APPROVAL_LOOP_STEPS,
  canonicalJson,
  deepFreeze,
  fail,
  hasAbsolutePathShape,
  isHex64,
  isLegalTransition,
  isPlainObject,
  isSafeText,
  normalizeActorId,
  sha256Hex,
} from './contract.mjs';
import { validateStepResult } from './evidence.mjs';

export function eventDigestOf(eventWithoutDigest) {
  return sha256Hex(canonicalJson(eventWithoutDigest));
}

/** 递归断言 JSON 载荷中不含绝对路径、外部链接、控制字符或越界片段。 */
export function assertSafePayload(value, path = 'payload') {
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return;
  if (typeof value === 'string') {
    if (!isSafeText(value, 500) || hasAbsolutePathShape(value)) {
      fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', `${path} is not a safe payload string`);
    }
    return;
  }
  if (Array.isArray(value)) {
    if (value.length > 128) {
      fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', `${path} is too long`);
    }
    value.forEach((item, i) => assertSafePayload(item, `${path}[${i}]`));
    return;
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value);
    if (keys.length > 32) {
      fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', `${path} has too many keys`);
    }
    for (const key of keys) {
      if (!/^[A-Za-z0-9_.:-]{1,60}$/.test(key)) {
        fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', `${path} has an invalid key`);
      }
      assertSafePayload(value[key], `${path}.${key}`);
    }
    return;
  }
  fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', `${path} is not canonical JSON serializable`);
}

export function validateActor(actor, code = 'APPROVAL_LOOP_REQUEST_INVALID') {
  if (!isPlainObject(actor) || !ACTOR_KINDS.includes(actor.kind)) {
    fail(code, 'actor must be an object with a supported kind');
  }
  const id = normalizeActorId(actor.id);
  if (!id) fail(code, 'actor.id must be a non-empty string');
  return Object.freeze({ kind: actor.kind, id });
}

export function finalizeSession(sessionWithoutDigest) {
  return deepFreeze({
    ...sessionWithoutDigest,
    digest: sha256Hex(canonicalJson(sessionWithoutDigest)),
  });
}

/**
 * 追加一个事件并产出新的深冻结 session（不修改入参）。
 * @param {object} session 当前已校验的 session
 * @param {{type:string,to:string,actor:object,payload:object}} spec
 */
export function commitEvent(session, spec) {
  const prev = session.events[session.events.length - 1];
  if (!isLegalTransition(session.state, spec.to)) {
    fail('APPROVAL_LOOP_STATE_INVALID',
      `illegal state transition: ${session.state} -> ${spec.to}`,
      { from: session.state, to: spec.to });
  }
  if (typeof spec.type !== 'string' || !/^[a-z-]{3,40}$/.test(spec.type)) {
    fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', 'event type is invalid');
  }
  if (!isPlainObject(spec.payload)) {
    fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', 'event payload must be a plain object');
  }
  assertSafePayload(spec.payload);
  const actor = validateActor(spec.actor, 'APPROVAL_LOOP_EVENT_CHAIN_INVALID');

  const eventWithoutDigest = {
    seq: prev.seq + 1,
    type: spec.type,
    from: session.state,
    to: spec.to,
    actor,
    reviewDigest: session.reviewDigest,
    payload: deepFreeze({ ...spec.payload }),
    prevEventDigest: prev.eventDigest,
  };
  const event = deepFreeze({
    ...eventWithoutDigest,
    eventDigest: eventDigestOf(eventWithoutDigest),
  });
  const events = deepFreeze([...session.events, event]);
  const base = {
    contract: APPROVAL_LOOP_CONTRACT_VERSION,
    sessionId: session.sessionId,
    state: spec.to,
    reviewDigest: session.reviewDigest,
    producedBy: session.producedBy,
    approvers: session.approvers,
    events,
  };
  if (isPlainObject(spec.payload.handoff)) base.handoff = deepFreeze({ ...spec.payload.handoff });
  return finalizeSession(base);
}

/** 从创世事件复算确定性 sessionId。 */
export function sessionIdOfGenesisPayload(genesisPayload) {
  return `al_${sha256Hex(canonicalJson(genesisPayload)).slice(0, 24)}`;
}

function validateEventShape(event, index, prevEvent, genesisReviewDigest) {
  if (!isPlainObject(event) || !isHex64(event.eventDigest)) {
    fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', `event[${index}] has an invalid shape`);
  }
  const { eventDigest, ...withoutDigest } = event;
  if (Object.keys(withoutDigest).sort().join(',') !== [
    'actor', 'from', 'payload', 'prevEventDigest', 'reviewDigest', 'seq', 'to', 'type',
  ].sort().join(',')) {
    fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', `event[${index}] has unexpected keys`);
  }
  if (eventDigest !== eventDigestOf(withoutDigest)) {
    fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', `event[${index}].eventDigest does not recompute`);
  }
  if (event.reviewDigest !== genesisReviewDigest) {
    fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', `event[${index}].reviewDigest is inconsistent`);
  }
  if (!Number.isInteger(event.seq) || event.seq !== index + 1) {
    fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', `event[${index}].seq is not monotonic`);
  }
  const expectedPrev = index === 0 ? APPROVAL_LOOP_GENESIS_PREV_DIGEST : prevEvent.eventDigest;
  if (event.prevEventDigest !== expectedPrev) {
    fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', `event[${index}].prevEventDigest breaks the chain`);
  }
  validateActor(event.actor, 'APPROVAL_LOOP_EVENT_CHAIN_INVALID');
  if (!isPlainObject(event.payload)) {
    fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', `event[${index}].payload must be an object`);
  }
  assertSafePayload(event.payload, `event[${index}].payload`);
  if (event.from !== null && typeof event.from !== 'string') {
    fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', `event[${index}].from is invalid`);
  }
  if (typeof event.to !== 'string') {
    fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', `event[${index}].to is invalid`);
  }
}

function validateGenesisPayload(payload) {
  if (payload.contract !== APPROVAL_LOOP_CONTRACT_VERSION
    || payload.reviewContract !== APPROVAL_LOOP_REVIEW_CONTRACT
    || payload.defaultDisposition !== APPROVAL_LOOP_DEFAULT_DISPOSITION
    || payload.sessionId !== sessionIdOfGenesisPayload({
      contract: payload.contract,
      reviewDigest: payload.reviewDigest,
      producedBy: payload.producedBy,
      approvers: payload.approvers,
    })) {
    fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', 'genesis payload does not determine sessionId');
  }
  const producedBy = normalizeActorId(payload.producedBy);
  if (!producedBy || !Array.isArray(payload.approvers) || payload.approvers.length === 0) {
    fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', 'genesis payload has invalid approvers or producer');
  }
  const normalizedApprovers = payload.approvers.map(normalizeActorId);
  if (normalizedApprovers.some((a) => !a)) {
    fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', 'genesis payload has invalid approver id');
  }
  const sorted = [...new Set(normalizedApprovers)].sort();
  if (canonicalJson(sorted) !== canonicalJson(payload.approvers)) {
    fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', 'genesis approvers are not normalized and sorted');
  }
  return { producedBy, approvers: Object.freeze(sorted) };
}

/**
 * 从创世事件重放完整事件链，返回 {session, digest}。
 * 任何链/摘要/载荷篡改抛 APPROVAL_LOOP_EVENT_CHAIN_INVALID；
 * 非法状态迁移抛 APPROVAL_LOOP_STATE_INVALID。
 */
export function replayEvents(events, expectedDigest) {
  if (!Array.isArray(events) || events.length === 0) {
    fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', 'events must be a non-empty array');
  }
  if (expectedDigest !== undefined && !isHex64(expectedDigest)) {
    fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', 'expectedDigest must be a 64-hex string');
  }
  const genesis = events[0];
  validateEventShape(genesis, 0, null, genesis.reviewDigest);
  if (!isHex64(genesis.reviewDigest)) {
    fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', 'genesis reviewDigest is invalid');
  }
  if (genesis.type !== 'session-created' || genesis.from !== null
    || genesis.to !== 'pending-approval'
    || genesis.prevEventDigest !== APPROVAL_LOOP_GENESIS_PREV_DIGEST
    || genesis.actor.kind !== 'ai') {
    fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', 'genesis event is invalid');
  }
  const { producedBy, approvers } = validateGenesisPayload(genesis.payload);
  const sessionId = genesis.payload.sessionId;
  const reviewDigest = genesis.reviewDigest;

  let state = 'pending-approval';
  let handoff;
  for (let i = 1; i < events.length; i += 1) {
    const event = events[i];
    validateEventShape(event, i, events[i - 1], reviewDigest);
    // Mutation anchor (M5/M6): replay follows from -> to and must catch broken chains.
    if (event.from !== state) {
      fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID',
        `event[${i}].from disagrees with replayed state ${state}`);
    }
    if (!isLegalTransition(state, event.to)) {
      fail('APPROVAL_LOOP_STATE_INVALID',
        `illegal state transition during replay: ${state} -> ${event.to}`,
        { from: state, to: event.to });
    }
    if (event.type === 'approval-granted' && event.actor.kind !== 'human') {
      fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', `event[${i}] is not a human approval`);
    }
    if (['step-passed', 'step-failed', 'git-review-blocked'].includes(event.type)) {
      try {
        validateStepResult(event.payload.result, event.payload.step);
      } catch {
        fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', `event[${i}].payload.result is invalid`);
      }
      if (!APPROVAL_LOOP_STEPS.includes(event.payload.step)) {
        fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', `event[${i}].payload.step is invalid`);
      }
    }
    state = event.to;
    if (state === 'closed') {
      handoff = Object.freeze({ ...event.payload.handoff });
    }
  }

  if (handoff === undefined && state === 'closed') {
    fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', 'closed state requires a handoff');
  }
  const base = {
    contract: APPROVAL_LOOP_CONTRACT_VERSION,
    sessionId,
    state,
    reviewDigest,
    producedBy,
    approvers,
    events: deepFreeze([...events]),
  };
  if (handoff !== undefined) base.handoff = handoff;
  const session = finalizeSession(base);
  if (expectedDigest !== undefined && session.digest !== expectedDigest) {
    fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', 'replayed session digest disagrees with expectedDigest');
  }
  return { session, digest: session.digest };
}

/** 在任何状态写入前重放并核对 session 对象，防止用篡改对象绕过门禁。 */
export function assertSessionIntegrity(session) {
  if (!isPlainObject(session) || !Array.isArray(session.events)) {
    fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', 'session is malformed');
  }
  const { session: replayed } = replayEvents(session.events, session.digest);
  const fields = ['contract', 'sessionId', 'state', 'reviewDigest', 'producedBy', 'approvers', 'handoff'];
  for (const key of fields) {
    if (canonicalJson(session[key]) !== canonicalJson(replayed[key])) {
      fail('APPROVAL_LOOP_EVENT_CHAIN_INVALID', `session.${key} disagrees with replayed events`);
    }
  }
  return replayed;
}

