/**
 * ATS-408 -- the HUMAN APPROVAL LOOP VIEW MODEL (`ai-approval-loop-view/v1`).
 *
 * WHAT THIS MODULE IS
 * -------------------
 * A pure ES module (no React, no JSX, no fs, no network, no DOM) that projects
 * an `ai-approval-loop/v1` session into a readable approval-loop view: state,
 * review digest, ordered event timeline, human-only action whitelist, the
 * "AI cannot change the main branch" banner, summary and a recomputable digest.
 *
 * HARD BOUNDARIES
 * ---------------
 *   - Read-only: never mutates `session` or `session.events`, never writes files,
 *     never runs git, never issues HTTP requests.
 *   - Approval power belongs to humans only: `allowedActions` is derived from
 *     `state` and `actor.kind === 'human'`; missing/non-human actors get [].
 *   - There is NO apply / merge / commit / push / auto-adopt path in this layer.
 *     `banner.mergePerformed` is always false; a `closed` handoff always states
 *     `mergeAction: 'human-only; not performed'`.
 *   - `selectEvent` accepts ONLY exact numeric membership in `timeline[].seq`.
 *     It never resolves, normalises or joins filesystem paths.
 *   - SHA-256 is implemented in pure JS so the same module can be imported by
 *     Node tests and by a Next.js client component without a Node builtin.
 */

export const APPROVAL_LOOP_VIEW_CONTRACT_VERSION = 'ai-approval-loop-view/v1';
export const HUMAN_ONLY_MERGE_ACTION = 'human-only; not performed';

const BANNER = Object.freeze({
  kind: 'human-only',
  label: '人工审批闭环：AI 不可直接改主分支',
  mergePerformed: false,
});

const FORBIDDEN_ACTIONS = Object.freeze([
  'apply', 'merge', 'commit', 'push', 'auto-adopt', 'auto-merge', 'adopt', 'apply-to-main',
]);

const TERMINAL_STATES = new Set([
  'rejected', 'revoked', 'typecheck-failed', 'test-failed', 'git-review-blocked', 'closed',
]);

/** The single legal step name for each state (run-step may only use this). */
const STEP_BY_STATE = Object.freeze({
  approved: 'typecheck',
  'typecheck-running': 'typecheck',
  'typecheck-passed': 'test-run',
  'test-running': 'test-run',
  'test-passed': 'git-review',
  'git-review-running': 'git-review',
});

const STEP_NAMES = Object.freeze({
  typecheck: '类型检查',
  'test-run': '测试运行',
  'git-review': 'Git 审核',
});

const EXPLICIT_LABELS = Object.freeze({
  'session-created': '会话创建',
  genesis: '会话创建',
  'session-genesis': '会话创建',
  created: '会话创建',
  'approval-granted': '人工批准',
  approved: '人工批准',
  rejected: '驳回',
  'session-rejected': '驳回',
  'approval-rejected': '驳回',
  reject: '驳回',
  revoked: '撤销',
  'session-revoked': '撤销',
  'approval-revoked': '撤销',
  revoke: '撤销',
});

function textOf(value) {
  return typeof value === 'string' ? value : '';
}

function stateRefOf(value) {
  if (value === undefined || value === null) return null;
  return textOf(value);
}

function seqOf(event) {
  return Number.isInteger(event?.seq) ? event.seq : null;
}

function isHumanActor(actor) {
  return Boolean(actor && typeof actor === 'object' && actor.kind === 'human');
}

/** `{actor}` is the canonical form; a bare actor object is also accepted. */
function resolveActor(options) {
  if (!options || typeof options !== 'object') return null;
  if (options.actor && typeof options.actor === 'object') return options.actor;
  if (typeof options.kind === 'string') return options;
  return null;
}

function phaseOf(event) {
  const direct = textOf(event?.payload?.step) || textOf(event?.step);
  if (STEP_NAMES[direct]) return direct;
  for (const state of [textOf(event?.to), textOf(event?.from)]) {
    const match = /^(typecheck|test|git-review)-/.exec(state);
    if (match) return match[1];
  }
  return null;
}

/**
 * Map step outcome flags to Chinese labels. Failure/blocked checks take
 * precedence over "passed", so a failed or blocked step is never displayed as
 * a success even if the event type is ambiguous.
 */
function outcomeLabel(phase, isStarted, isPassed, isFailed, isBlocked) {
  const name = STEP_NAMES[phase] ?? '步骤'; // anchor-M2: outcome label priority
  if (isBlocked) return `${name}阻断`;
  if (isFailed) return `${name}失败`;
  if (isStarted) return `${name}开始`;
  if (isPassed) return `${name}通过`;
  return null;
}

function eventLabelOf(event) {
  const type = textOf(event?.type);
  const to = textOf(event?.to);
  const isStarted = /started|start/i.test(type) || /-running$/.test(to);
  const isPassed = /passed|pass/i.test(type) || /-passed$/.test(to);
  const isFailed = /failed|fail/i.test(type) || /-failed$/.test(to);
  const isBlocked = /blocked|block/i.test(type) || /-blocked$/.test(to);
  const outcome = outcomeLabel(phaseOf(event), isStarted, isPassed, isFailed, isBlocked);
  if (outcome) return outcome;
  if (EXPLICIT_LABELS[type]) return EXPLICIT_LABELS[type];
  return type ? `事件（${type}）` : '事件（未知）';
}

function invalidSeq() {
  const error = new Error('approval loop event seq is not listed in timeline');
  error.code = 'APPROVAL_LOOP_VIEW_SEQ_INVALID';
  return error;
}

/**
 * Read-only projection of `session.events`, sorted by `seq` ascending
 * (stable on duplicate seq). Never modifies the original event objects.
 */
function projectTimeline(session) {
  const events = Array.isArray(session?.events) ? session.events : [];
  const ordered = events
    .map((event, index) => ({ event, index }))
    .sort((a, b) => (seqOf(a.event) ?? -1) - (seqOf(b.event) ?? -1) || a.index - b.index);
  const out = ordered.map(({ event }) => {
    const rawActor = event?.actor;
    const actor = Object.freeze({
      kind: textOf(rawActor?.kind),
      id: textOf(rawActor?.id ?? rawActor),
    });
    return Object.freeze({
      seq: seqOf(event),
      type: textOf(event?.type),
      label: eventLabelOf(event),
      actor,
      from: stateRefOf(event?.from),
      to: stateRefOf(event?.to),
      eventDigest: textOf(event?.eventDigest),
    });
  });
  return Object.freeze(out); // anchor-M1
}

/**
 * Derive the human action whitelist from the current state and actor only.
 * Forbidden main-branch landing actions are filtered out unconditionally.
 */
function deriveAllowedActions(state, actor) {
  const actions = [];
  if (!isHumanActor(actor)) return Object.freeze(actions); // anchor-M4
  if (state === 'pending-approval') {
    actions.push('approve', 'reject', 'revoke');
  } else if (!TERMINAL_STATES.has(state)) {
    actions.push('revoke');
    if (STEP_BY_STATE[state]) actions.push('run-step');
  }
  return Object.freeze(actions.filter((a) => !FORBIDDEN_ACTIONS.includes(a))); // anchor-M3
}

function deriveApprovalActor(session, timeline) {
  const granted = timeline.find((item) => item.type === 'approval-granted');
  if (granted?.actor?.id) return granted.actor.id;
  const approver = session?.approver;
  if (typeof approver === 'string') return approver;
  if (approver && typeof approver === 'object') {
    return textOf(approver.id ?? approver.name);
  }
  return '';
}

function normalizeHandoff(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const key of ['reason', 'reviewDigest', 'eventCount']) {
    if (raw[key] !== undefined) out[key] = raw[key];
  }
  return out;
}

function buildSummary(session, state, reviewDigest, timeline) {
  const approvalActor = deriveApprovalActor(session, timeline);
  const isClosed = state === 'closed';
  const handoff = isClosed
    ? Object.freeze({ ...normalizeHandoff(session?.handoff), mergeAction: HUMAN_ONLY_MERGE_ACTION }) // anchor-M6
    : (session?.handoff && typeof session.handoff === 'object'
      ? Object.freeze({ ...normalizeHandoff(session.handoff), mergeAction: HUMAN_ONLY_MERGE_ACTION })
      : undefined);
  return Object.freeze({
    state,
    eventCount: timeline.length,
    reviewDigest,
    ...(approvalActor ? { approvalActor } : {}),
    ...(handoff ? { handoff } : {}),
    ...(isClosed ? { mergeAction: HUMAN_ONLY_MERGE_ACTION } : {}),
  });
}

/** Canonical JSON: sorted object keys, no undefined, arrays in original order. */
export function canonicalJson(value) {
  if (value === undefined || value === null) return 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/* --- pure JS SHA-256 (FIPS 180-4) ------------------------------------- */
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x, n) {
  return (x >>> n) | (x << (32 - n));
}

export function sha256Hex(bytes) {
  const bitLen = bytes.length * 8;
  const padded = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(padded);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(padded - 8, Math.floor(bitLen / 0x100000000), false);
  dv.setUint32(padded - 4, bitLen >>> 0, false);
  let [h0, h1, h2, h3, h4, h5, h6, h7] = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const w = new Uint32Array(64);
  for (let off = 0; off < padded; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0')).join('');
}

/**
 * Build the `ai-approval-loop-view/v1` projection of a session.
 *
 * `options` is `{ actor }`; missing or non-human actors yield no actions.
 */
export function buildApprovalView(session, options) {
  const actor = resolveActor(options);
  const state = textOf(session?.state);
  const reviewDigest = textOf(session?.reviewDigest) || textOf(session?.review?.digest);
  const timeline = projectTimeline(session);
  const allowedActions = deriveAllowedActions(state, actor);
  const currentStep = isHumanActor(actor) ? (STEP_BY_STATE[state] ?? null) : null;
  const allowedSteps = Object.freeze(currentStep ? [currentStep] : []);
  const summary = buildSummary(session, state, reviewDigest, timeline);
  const viewWithoutDigest = Object.freeze({
    contract: APPROVAL_LOOP_VIEW_CONTRACT_VERSION,
    state,
    reviewDigest,
    timeline,
    allowedActions,
    banner: BANNER,
    summary,
    currentStep,
    allowedSteps,
  });
  return Object.freeze({
    ...viewWithoutDigest,
    digest: sha256Hex(new TextEncoder().encode(canonicalJson(viewWithoutDigest))), // anchor-M7
  });
}

/**
 * Select a timeline event by EXACT numeric membership in `view.timeline[].seq`.
 * Any other value (string, fraction, out-of-range, missing, non-number) is
 * rejected with `code:'APPROVAL_LOOP_VIEW_SEQ_INVALID'`.
 */
export function selectEvent(view, seq) {
  const timeline = Array.isArray(view?.timeline) ? view.timeline : [];
  // anchor-M8: exact membership in timeline[].seq is the only seq authority.
  if (!Number.isInteger(seq) || !timeline.some((item) => item?.seq === seq)) {
    throw invalidSeq();
  }
  return timeline.find((item) => item?.seq === seq);
}
