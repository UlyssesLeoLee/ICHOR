/**
 * ATS-407 ｜ ai-diff-review/v1 契约常量与共用工具（纯内存、零副作用）。
 *
 * 本层只把 ATS-406 的 worktree-candidate/v1 result 变成可审查的双栏材料：
 * 不写文件、不 spawn 进程、不发起网络、不存在采纳/应用/合并/提交/执行路径。
 */
import crypto from 'node:crypto';

/** 本层契约版本（与泳道 B 锁定）。 */
export const DIFF_REVIEW_CONTRACT_VERSION = 'ai-diff-review/v1';
/** 默认处置：绝不采纳。 */
export const DIFF_REVIEW_DEFAULT_DISPOSITION = 'not-adopted';
/** 采纳策略：人工独占。 */
export const DIFF_REVIEW_ADOPTION_POLICY = 'human-only; no apply, merge, commit or execution';
/** 证据来源固定为 ATS-406 result，不伪造外部证据链接。 */
export const DIFF_REVIEW_EVIDENCE_SOURCE = 'ats406-result';

/** 错误码集中定义；调用方按 err.code 分支，不解析消息文本。 */
export const DIFF_REVIEW_ERROR_CODES = Object.freeze([
  'DIFF_REVIEW_REQUEST_INVALID',
  'DIFF_REVIEW_DIFF_INVALID',
  'DIFF_REVIEW_EVIDENCE_INVALID',
  'DIFF_REVIEW_ADOPTION_FORBIDDEN',
  'DIFF_REVIEW_INTERNAL_ERROR',
  'DIFF_REVIEW_BODY_TOO_LARGE',
  'INVALID_REQUEST_BODY',
  'METHOD_NOT_ALLOWED',
  'NOT_FOUND',
]);

const HEX40 = /^[0-9a-fA-F]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const CANDIDATE_PATH = /^candidates\/ti_[0-9a-f]{24}\.spec\.mjs\.draft$/;
const DIFF_PATH = /^ats406-candidate\.diff$/;
const INTENT_ID = /^ti_[0-9a-f]{24}$/;
const DIFF_FILENAME = /^ti_[0-9a-f]{24}\.spec\.mjs\.draft$/;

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

/** 规范 JSON：键排序、无 undefined、数组保持原序（与 planner/generator 同口径）。 */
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

export function isHex40(value) {
  return typeof value === 'string' && HEX40.test(value);
}

export function isHex64(value) {
  return typeof value === 'string' && HEX64.test(value);
}

export function isIntentId(value) {
  return typeof value === 'string' && INTENT_ID.test(value);
}

export function isDraftFileName(value) {
  return typeof value === 'string' && DIFF_FILENAME.test(value);
}

/** 安全相对路径白名单：只允许 ATS-406 产出的候选与差异文件名。 */
export function isSafeDiffPath(value) {
  if (typeof value !== 'string' || !value || value.length > 200) return false;
  if (value.includes('\\') || value.includes('..')) return false;
  if (/[\x00-\x1F\x7F]/.test(value)) return false;
  if (value.startsWith('/') || /^[A-Za-z]:/.test(value)) return false;
  return CANDIDATE_PATH.test(value) || DIFF_PATH.test(value);
}

/** 拒绝任何绝对路径形态（防止 ATS-406 result 的 worktreePath 混入证据）。 */
export function hasAbsolutePathShape(value) {
  if (typeof value !== 'string') return false;
  return value.startsWith('/') || value.startsWith('\\')
    || /^[A-Za-z]:[\\/]/.test(value)
    || value.includes('\\\\');
}

/** 契约描述：不含任何密钥、端点或本机绝对路径。 */
export function describeDiffReviewContract() {
  return {
    contract: DIFF_REVIEW_CONTRACT_VERSION,
    defaultDisposition: DIFF_REVIEW_DEFAULT_DISPOSITION,
    adoptionPolicy: DIFF_REVIEW_ADOPTION_POLICY,
    errorCodes: [...DIFF_REVIEW_ERROR_CODES],
    routes: [
      'GET /api/diff-review/contract',
      'POST /api/diff-review/review  {worktreeResult, tests?}',
      'POST /api/diff-review/adopt   (always 403 DIFF_REVIEW_ADOPTION_FORBIDDEN)',
    ],
    bodyLimitBytes: 1024 * 1024,
    pathAllowlist: ['candidates/ti_<24hex>.spec.mjs.draft', 'ats406-candidate.diff'],
    evidencePolicy:
      'every evidence ref is copied from the ATS-406 worktree-candidate/v1 result with source=ats406-result; no absolute paths, no createdAt, no fabricated external links; required hashes and provenance fields are validated before use.',
    impactedTestsPolicy:
      'only whole-token exact matches against the caller-injected tests catalog in draft.provenance or diff added lines; no injected catalog or no hits yields an empty array and summary.impactedTestsUnknown=true; test names are never invented.',
    digestPolicy:
      'review.digest = sha256(canonicalJson(reviewWithoutDigest)) with sorted keys, no undefined values and original array order; the entire review object is deterministic and deeply frozen.',
    adoptionPolicyDetail:
      'there is no apply, merge, commit or execution path. adoptReview() always throws DIFF_REVIEW_ADOPTION_FORBIDDEN and POST /api/diff-review/adopt always returns 403. Approval state machine and landing belong to ATS-408 (ATS-210 hard constraint continues).',
    writePolicy:
      'this layer is pure in-memory: no file writes, no child processes, no network calls; a static guard scans server/ai/diff-review/** with an --inject negative control.',
  };
}
