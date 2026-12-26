/**
 * ATS-408 ｜ ai-approval-loop/v1 契约常量与共用原语（纯内存、零副作用）。
 *
 * 审批权只属于人；本层不写文件、不启动进程、不发起网络，
 * 也不存在任何自动合入/落地路径。
 */
import crypto from 'node:crypto';

/** 本层契约版本（与泳道 B 锁定）。 */
export const APPROVAL_LOOP_CONTRACT_VERSION = 'ai-approval-loop/v1';
/** 上游审查契约版本。 */
export const APPROVAL_LOOP_REVIEW_CONTRACT = 'ai-diff-review/v1';
/** 默认处置：绝不采纳。 */
export const APPROVAL_LOOP_DEFAULT_DISPOSITION = 'not-adopted';
/** 人工合入交接常量。 */
export const APPROVAL_LOOP_HANDOFF_ACTION = 'human-only; not performed';
/** 创世事件前驱摘要。 */
export const APPROVAL_LOOP_GENESIS_PREV_DIGEST = '0'.repeat(64);

/** 错误码集中定义；调用方按 err.code 分支，不解析消息文本。 */
export const APPROVAL_LOOP_ERROR_CODES = Object.freeze([
  'APPROVAL_LOOP_REQUEST_INVALID',
  'APPROVAL_LOOP_REVIEW_INVALID',
  'APPROVAL_LOOP_APPROVER_INVALID',
  'APPROVAL_LOOP_AI_APPROVAL_FORBIDDEN',
  'APPROVAL_LOOP_SELF_APPROVAL_FORBIDDEN',
  'APPROVAL_LOOP_REVIEW_DIGEST_MISMATCH',
  'APPROVAL_LOOP_NOT_APPROVED',
  'APPROVAL_LOOP_STATE_INVALID',
  'APPROVAL_LOOP_EVENT_CHAIN_INVALID',
  'APPROVAL_LOOP_EVIDENCE_INVALID',
  'APPROVAL_LOOP_STEP_UNAVAILABLE',
  'APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN',
  'APPROVAL_LOOP_INTERNAL_ERROR',
  'APPROVAL_LOOP_BODY_TOO_LARGE',
  'INVALID_REQUEST_BODY',
  'METHOD_NOT_ALLOWED',
  'NOT_FOUND',
]);

export const APPROVAL_LOOP_REQUEST_INVALID = 'APPROVAL_LOOP_REQUEST_INVALID';
export const APPROVAL_LOOP_REVIEW_INVALID = 'APPROVAL_LOOP_REVIEW_INVALID';
export const APPROVAL_LOOP_APPROVER_INVALID = 'APPROVAL_LOOP_APPROVER_INVALID';
export const APPROVAL_LOOP_AI_APPROVAL_FORBIDDEN = 'APPROVAL_LOOP_AI_APPROVAL_FORBIDDEN';
export const APPROVAL_LOOP_SELF_APPROVAL_FORBIDDEN = 'APPROVAL_LOOP_SELF_APPROVAL_FORBIDDEN';
export const APPROVAL_LOOP_REVIEW_DIGEST_MISMATCH = 'APPROVAL_LOOP_REVIEW_DIGEST_MISMATCH';
export const APPROVAL_LOOP_NOT_APPROVED = 'APPROVAL_LOOP_NOT_APPROVED';
export const APPROVAL_LOOP_STATE_INVALID = 'APPROVAL_LOOP_STATE_INVALID';
export const APPROVAL_LOOP_EVENT_CHAIN_INVALID = 'APPROVAL_LOOP_EVENT_CHAIN_INVALID';
export const APPROVAL_LOOP_EVIDENCE_INVALID = 'APPROVAL_LOOP_EVIDENCE_INVALID';
export const APPROVAL_LOOP_STEP_UNAVAILABLE = 'APPROVAL_LOOP_STEP_UNAVAILABLE';
export const APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN = 'APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN';
export const APPROVAL_LOOP_INTERNAL_ERROR = 'APPROVAL_LOOP_INTERNAL_ERROR';
export const APPROVAL_LOOP_BODY_TOO_LARGE = 'APPROVAL_LOOP_BODY_TOO_LARGE';
export const INVALID_REQUEST_BODY = 'INVALID_REQUEST_BODY';
export const METHOD_NOT_ALLOWED = 'METHOD_NOT_ALLOWED';
export const NOT_FOUND = 'NOT_FOUND';

/** 状态集合与合法迁移表（非法迁移一律 APPROVAL_LOOP_STATE_INVALID）。 */
export const APPROVAL_LOOP_STATES = Object.freeze([
  'pending-approval', 'approved',
  'typecheck-running', 'typecheck-passed', 'typecheck-failed',
  'test-running', 'test-passed', 'test-failed',
  'git-review-running', 'git-review-blocked',
  'rejected', 'revoked', 'closed',
]);

export const APPROVAL_LOOP_TERMINAL_STATES = Object.freeze([
  'rejected', 'revoked', 'typecheck-failed', 'test-failed', 'git-review-blocked', 'closed',
]);

export const APPROVAL_LOOP_TRANSITIONS = Object.freeze({
  'pending-approval': Object.freeze(['approved', 'rejected', 'revoked']),
  'approved': Object.freeze(['typecheck-running', 'revoked']),
  'typecheck-running': Object.freeze(['typecheck-passed', 'typecheck-failed', 'revoked']),
  'typecheck-passed': Object.freeze(['test-running', 'revoked']),
  'test-running': Object.freeze(['test-passed', 'test-failed', 'revoked']),
  'test-passed': Object.freeze(['git-review-running', 'revoked']),
  'git-review-running': Object.freeze(['closed', 'git-review-blocked', 'revoked']),
});

export const APPROVAL_LOOP_STEPS = Object.freeze(['typecheck', 'test-run', 'git-review']);

export const STEP_START_STATE = Object.freeze({
  typecheck: 'approved',
  'test-run': 'typecheck-passed',
  'git-review': 'test-passed',
});

export const STEP_RUNNING_STATE = Object.freeze({
  typecheck: 'typecheck-running',
  'test-run': 'test-running',
  'git-review': 'git-review-running',
});

export const ACTOR_KINDS = Object.freeze(['human', 'ai', 'runner', 'system']);

export const EVIDENCE_SOURCES = Object.freeze([
  'ats406-result',
  'ats407-review',
  'approval-loop',
  'runner:typecheck',
  'runner:test-run',
  'runner:git-review',
]);

const HEX64 = /^[0-9a-f]{64}$/;
const URL_SCHEME = /[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;

export function fail(code, message, details) {
  const error = new Error(message);
  error.code = code;
  if (details !== undefined) error.details = details;
  throw error;
}

export function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function sha256Hex(text) {
  return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
}

/** 规范 JSON：键排序、无 undefined、数组保持原序（与 ATS-407 同口径）。 */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

export function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

export function isHex64(value) {
  return typeof value === 'string' && HEX64.test(value);
}

/** 规范化审批人/产出自称：trim、折叠内部空白、小写。 */
export function normalizeActorId(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().replace(/\s+/g, ' ').toLowerCase();
  if (!normalized || normalized.length > 200 || /[\x00-\x1F\x7F]/.test(normalized)) return null;
  return normalized;
}

/** 拒绝绝对路径、UNC、盘符与外部链接形态。 */
export function hasAbsolutePathShape(value) {
  if (typeof value !== 'string') return false;
  return value.startsWith('/') || value.startsWith('\\')
    || /^[A-Za-z]:[\\/]/.test(value)
    || value.includes('\\\\')
    || URL_SCHEME.test(value);
}

export function isSafeText(value, maxLength = 500) {
  if (typeof value !== 'string' || !value || value.length > maxLength) return false;
  if (/[\x00-\x1F\x7F]/.test(value)) return false;
  if (hasAbsolutePathShape(value)) return false;
  if (value.includes('..') || value.includes('\\')) return false;
  return true;
}

export function isLegalTransition(from, to) {
  const allowed = APPROVAL_LOOP_TRANSITIONS[from];
  return Boolean(allowed && allowed.includes(to));
}

/** 契约描述：不含任何本机绝对路径或密钥。 */
export function describeApprovalLoopContract() {
  return {
    contract: APPROVAL_LOOP_CONTRACT_VERSION,
    reviewContract: APPROVAL_LOOP_REVIEW_CONTRACT,
    defaultDisposition: APPROVAL_LOOP_DEFAULT_DISPOSITION,
    handoffAction: APPROVAL_LOOP_HANDOFF_ACTION,
    states: [...APPROVAL_LOOP_STATES],
    terminalStates: [...APPROVAL_LOOP_TERMINAL_STATES],
    transitions: Object.fromEntries(
      Object.entries(APPROVAL_LOOP_TRANSITIONS).map(([k, v]) => [k, [...v]]),
    ),
    steps: [...APPROVAL_LOOP_STEPS],
    errorCodes: [...APPROVAL_LOOP_ERROR_CODES],
    routes: [
      'GET /api/approval-loop/contract',
      'POST /api/approval-loop/sessions  {review, approvers, producedBy}',
      'GET /api/approval-loop/sessions/:id',
      'GET /api/approval-loop/sessions/:id/events',
      'POST /api/approval-loop/sessions/:id/approve  {approver, reviewDigest, reason?}',
      'POST /api/approval-loop/sessions/:id/reject   {approver, reason?}',
      'POST /api/approval-loop/sessions/:id/revoke   {approver, reason?}',
      'POST /api/approval-loop/sessions/:id/steps/:step  {actor}',
      'POST /api/approval-loop/auto-merge  (always 403 APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN)',
    ],
    bodyLimitBytes: 1024 * 1024,
    approvalPolicy:
      'only a normalized human id in the approvers allowlist may approve, reject or revoke; '
      + 'normalized approver must differ from producedBy; every approval binds reviewDigest '
      + 'recomputed from the ATS-407 review.',
    eventPolicy:
      'every event carries seq, type, from, to, actor, reviewDigest, payload, prevEventDigest '
      + 'and eventDigest = sha256(canonicalJson(eventWithoutDigest)); genesis prevEventDigest '
      + 'is 64 zeros; replayEvents recomputes the unique state and session digest.',
    stepPolicy:
      'no step starts before approval; step start and finish are both recorded; outcome is '
      + 'derived only from the injected runner result; a missing runner yields '
      + 'APPROVAL_LOOP_STEP_UNAVAILABLE instead of a silent pass.',
    evidencePolicy:
      'step results contain only ok, summary, evidenceRefs and optional checks; every evidence '
      + 'ref is {kind,label,value,source} and must not contain absolute paths, UNC paths, drive '
      + 'letters or external links.',
    writePolicy:
      'pure in-memory core with node:crypto only: no file writes, no child processes, no network '
      + 'and no automatic merge or landing path. autoMerge, applyToMain and commitCandidate always '
      + 'throw APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN; closing a session attaches a human-only handoff.',
  };
}
