/**
 * ATS-409 ｜ ai-quality-gate/v1 契约常量与共用原语（纯内存、零副作用）。
 *
 * 三项必需关卡严格顺序；无静默通过；绝不自动提交或合并。
 * 本层只依赖 node:crypto，不写文件、不启动进程、不发起网络。
 */
import crypto from 'node:crypto';

/** 本层契约版本（与 W7 §2.1 锁定）。 */
export const QUALITY_GATE_CONTRACT_VERSION = 'ai-quality-gate/v1';
/** 上游 ATS-408 审批契约版本。 */
export const QUALITY_GATE_APPROVAL_CONTRACT = 'ai-approval-loop/v1';
/** 上游 ATS-407 审查契约版本。 */
export const QUALITY_GATE_REVIEW_CONTRACT = 'ai-diff-review/v1';
/** 上游 ATS-416 断言守卫契约版本。 */
export const QUALITY_GATE_ASSERTION_CONTRACT = 'ai-assertion-guard/v1';
/** 三项必需关卡，顺序严格。 */
export const QUALITY_GATE_CHECKS = Object.freeze(['lint', 'typecheck', 'controlled-retest']);
/** 人工合入交接常量：passed 只表示可以交接，不代表已合入。 */
export const QUALITY_GATE_HANDOFF_ACTION = 'human-only; not performed';
/** 首条 check 的前驱摘要。 */
export const QUALITY_GATE_GENESIS_PREV_DIGEST = '0'.repeat(64);
/** ATS-408 已批准且未 closed 的状态集合（按 server/ai/approval/contract.mjs）。 */
export const QUALITY_GATE_APPROVED_STATES = Object.freeze([
  'approved',
  'typecheck-running', 'typecheck-passed',
  'test-running', 'test-passed',
  'git-review-running',
]);
/** 允许的 check 运行结果。 */
export const QUALITY_GATE_OUTCOMES = Object.freeze(['passed', 'failed', 'blocked']);

/** 错误码集中定义；调用方按 err.code 分支，不解析消息文本。 */
export const QUALITY_GATE_ERROR_CODES = Object.freeze([
  'QUALITY_GATE_REQUEST_INVALID',
  'QUALITY_GATE_SESSION_INVALID',
  'QUALITY_GATE_REVIEW_INVALID',
  'QUALITY_GATE_REVIEW_DIGEST_MISMATCH',
  'QUALITY_GATE_NOT_APPROVED',
  'QUALITY_GATE_STATE_INVALID',
  'QUALITY_GATE_CHAIN_INVALID',
  'QUALITY_GATE_EVIDENCE_INVALID',
  'QUALITY_GATE_ASSERTION_DECISION_REQUIRED',
  'QUALITY_GATE_ASSERTION_WEAKENED',
  'QUALITY_GATE_STEP_UNAVAILABLE',
  'QUALITY_GATE_MERGE_FORBIDDEN',
  'QUALITY_GATE_INTERNAL_ERROR',
  'QUALITY_GATE_BODY_TOO_LARGE',
  'INVALID_REQUEST_BODY',
  'METHOD_NOT_ALLOWED',
  'NOT_FOUND',
]);

export const QUALITY_GATE_REQUEST_INVALID = 'QUALITY_GATE_REQUEST_INVALID';
export const QUALITY_GATE_SESSION_INVALID = 'QUALITY_GATE_SESSION_INVALID';
export const QUALITY_GATE_REVIEW_INVALID = 'QUALITY_GATE_REVIEW_INVALID';
export const QUALITY_GATE_REVIEW_DIGEST_MISMATCH = 'QUALITY_GATE_REVIEW_DIGEST_MISMATCH';
export const QUALITY_GATE_NOT_APPROVED = 'QUALITY_GATE_NOT_APPROVED';
export const QUALITY_GATE_STATE_INVALID = 'QUALITY_GATE_STATE_INVALID';
export const QUALITY_GATE_CHAIN_INVALID = 'QUALITY_GATE_CHAIN_INVALID';
export const QUALITY_GATE_EVIDENCE_INVALID = 'QUALITY_GATE_EVIDENCE_INVALID';
export const QUALITY_GATE_ASSERTION_DECISION_REQUIRED = 'QUALITY_GATE_ASSERTION_DECISION_REQUIRED';
export const QUALITY_GATE_ASSERTION_WEAKENED = 'QUALITY_GATE_ASSERTION_WEAKENED';
export const QUALITY_GATE_STEP_UNAVAILABLE = 'QUALITY_GATE_STEP_UNAVAILABLE';
export const QUALITY_GATE_MERGE_FORBIDDEN = 'QUALITY_GATE_MERGE_FORBIDDEN';
export const QUALITY_GATE_INTERNAL_ERROR = 'QUALITY_GATE_INTERNAL_ERROR';
export const QUALITY_GATE_BODY_TOO_LARGE = 'QUALITY_GATE_BODY_TOO_LARGE';
export const INVALID_REQUEST_BODY = 'INVALID_REQUEST_BODY';
export const METHOD_NOT_ALLOWED = 'METHOD_NOT_ALLOWED';
export const NOT_FOUND = 'NOT_FOUND';

const HEX64 = /^[0-9a-f]{64}$/;
const SESSION_ID = /^al_[0-9a-f]{24}$/;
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

export function isSessionId(value) {
  return typeof value === 'string' && SESSION_ID.test(value);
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

/** 契约描述：不含任何本机绝对路径、端点或密钥。 */
export function describeQualityGateContract() {
  return {
    contract: QUALITY_GATE_CONTRACT_VERSION,
    approvalContract: QUALITY_GATE_APPROVAL_CONTRACT,
    reviewContract: QUALITY_GATE_REVIEW_CONTRACT,
    assertionContract: QUALITY_GATE_ASSERTION_CONTRACT,
    checks: [...QUALITY_GATE_CHECKS],
    approvedSessionStates: [...QUALITY_GATE_APPROVED_STATES],
    outcomes: [...QUALITY_GATE_OUTCOMES],
    handoffAction: QUALITY_GATE_HANDOFF_ACTION,
    errorCodes: [...QUALITY_GATE_ERROR_CODES],
    routes: [
      'GET /api/quality-gate/contract',
      'POST /api/quality-gate/gates  {session,review,assertionDecision?}',
      'GET /api/quality-gate/gates/:id',
      'GET /api/quality-gate/gates/:id/checks',
      'POST /api/quality-gate/gates/:id/run  {actor}',
      'POST /api/quality-gate/gates/:id/force-pass  (always 403 QUALITY_GATE_MERGE_FORBIDDEN)',
      'POST /api/quality-gate/merge  (always 403 QUALITY_GATE_MERGE_FORBIDDEN)',
    ],
    bodyLimitBytes: 1024 * 1024,
    orderPolicy:
      'checks must run in strict order lint -> typecheck -> controlled-retest; a check may only '
      + 'start when all earlier checks are passed; runQualityGate executes the next pending check '
      + 'using only a pre-injected runner.',
    noSilentPassPolicy:
      'only a runner actually returning outcome=passed is recorded as passed; a missing runner, '
      + 'thrown exception or failed/blocked outcome refuses downstream checks and leaves the gate '
      + 'failed or blocked.',
    assertionPolicy:
      'assertionDecision={contract, weakened, requiresHighRiskReview, digest} from ATS-416 is '
      + 'required; a missing decision yields QUALITY_GATE_ASSERTION_DECISION_REQUIRED; weakened=true '
      + 'or requiresHighRiskReview=true yields QUALITY_GATE_ASSERTION_WEAKENED and a blocked gate.',
    digestPolicy:
      'gateId = qg_ + sha256(canonicalJson(genesis)).slice(0,24); gate.digest = '
      + 'sha256(canonicalJson(gateWithoutDigest)) covers session.reviewDigest, assertionGuard, '
      + 'every check record and the handoff; every check carries prevCheckDigest and checkDigest; '
      + 'replayChecks recomputes the unique state and digest.',
    evidencePolicy:
      'every evidence ref is {kind,label,value,source} and must not contain absolute paths, UNC '
      + 'paths, drive letters or external links.',
    writePolicy:
      'pure in-memory core with node:crypto only: no file writes, no child processes, no network '
      + 'and no landing path. forcePass, merge and commitCandidate always throw '
      + 'QUALITY_GATE_MERGE_FORBIDDEN; status=passed only means ready for human-only merge handoff.',
  };
}
