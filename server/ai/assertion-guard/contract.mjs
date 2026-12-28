/**
 * ATS-416 ｜ ai-assertion-guard/v1 契约常量与共用工具（纯内存、零副作用）。
 *
 * 本层只读 ATS-407 review 的 + 新增行（对照同文件/hunk 的 - 删除行），
 * 输出断言弱化判定；不写文件、不 spawn 进程、不发起网络、不存在自动落地路径。
 */
import crypto from 'node:crypto';

/** 本层契约版本（与 W7 §2.2 锁定）。 */
export const ASSERTION_GUARD_CONTRACT_VERSION = 'ai-assertion-guard/v1';
/** 采纳策略：人工独占，修改断言/等待策略必须进入高风险审查。 */
export const ASSERTION_GUARD_ADOPTION_POLICY =
  'human-only; high-risk review required; no auto commit or merge';
/** 证据来源沿用 ATS-407 review 的引用，不伪造外部链接。 */
export const ASSERTION_GUARD_EVIDENCE_SOURCE = 'ats406-result';

/** 错误码集中定义；调用方按 err.code 分支，不解析消息文本。 */
export const ASSERTION_GUARD_ERROR_CODES = Object.freeze([
  'ASSERTION_GUARD_REVIEW_INVALID',
  'ASSERTION_GUARD_DIFF_INVALID',
  'ASSERTION_GUARD_EVIDENCE_INVALID',
  'ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN',
  'ASSERTION_GUARD_INTERNAL_ERROR',
  'ASSERTION_GUARD_BODY_TOO_LARGE',
  'INVALID_REQUEST_BODY',
  'METHOD_NOT_ALLOWED',
  'NOT_FOUND',
]);

const HEX64 = /^[0-9a-f]{64}$/;
const CANDIDATE_PATH = /^candidates\/ti_[0-9a-f]{24}\.spec\.mjs\.draft$/;
const DIFF_PATH = /^ats406-candidate\.diff$/;
const EXTERNAL_LINK = /^(?:https?|ftp|file|mailto|data):|^www\./i;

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

/** 安全相对路径白名单：与 ATS-407 严格一致。 */
export function isSafeDiffPath(value) {
  if (typeof value !== 'string' || !value || value.length > 200) return false;
  if (value.includes('\\') || value.includes('..')) return false;
  if (/[\x00-\x1F\x7F]/.test(value)) return false;
  if (value.startsWith('/') || /^[A-Za-z]:/.test(value)) return false;
  return CANDIDATE_PATH.test(value) || DIFF_PATH.test(value);
}

/** 拒绝绝对路径、UNC、盘符与外部链接形态。 */
export function hasForbiddenEvidenceShape(value) {
  if (typeof value !== 'string') return false;
  return value.startsWith('/') || value.startsWith('\\')
    || /^[A-Za-z]:[\\/]/.test(value)
    || value.includes('\\\\')
    || EXTERNAL_LINK.test(value.trim());
}

/** 契约描述：不含任何密钥、端点或本机绝对路径。 */
export function describeAssertionGuardContract() {
  return {
    contract: ASSERTION_GUARD_CONTRACT_VERSION,
    adoptionPolicy: ASSERTION_GUARD_ADOPTION_POLICY,
    errorCodes: [...ASSERTION_GUARD_ERROR_CODES],
    routes: [
      'GET /api/assertion-guard/contract',
      'POST /api/assertion-guard/analyze  {review}',
      'POST /api/assertion-guard/auto-commit  (always 403 ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN)',
      'POST /api/assertion-guard/auto-merge  (always 403 ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN)',
    ],
    bodyLimitBytes: 1024 * 1024,
    pathAllowlist: ['candidates/ti_<24hex>.spec.mjs.draft', 'ats406-candidate.diff'],
    inputPolicy:
      'input is an ATS-407 ai-diff-review/v1 review with defaultDisposition=not-adopted and a recomputable review.digest; only + added rows are analyzed against - deleted rows in the same file and hunk; safe relative path whitelist and hunk row-count checks are enforced.',
    detectionPolicy:
      'case-insensitive, whitespace-tolerant detection of removed or weakened expect/matchers, removed or relaxed wait/timeout (waitFor, waitForURL, setDefaultTimeout, test.setTimeout, timeout:), test.fixme/test.skip/test.only/.skip(/.fixme(, expect.soft, error swallowing catch{} and console.log replacements.',
    riskPolicy:
      'any weakening or wait/timeout policy change sets weakened=true, requiresHighRiskReview=true and risk=high; wait/timeout changes require high-risk review even without a direct assertion deletion; clean diffs yield weakened=false, requiresHighRiskReview=false, risk=low and findings=[].',
    evidencePolicy:
      'evidenceRefs are copied from the ATS-407 review file/hunk refs; absolute paths, UNC paths, drive letters and external links are rejected with ASSERTION_GUARD_EVIDENCE_INVALID; findings carry relative path and line number.',
    digestPolicy:
      'decision.digest = sha256(canonicalJson(decisionWithoutDigest)) covering findings, reviewDigest and all policy fields; the entire decision object is deterministic and deeply frozen.',
    landingPolicy:
      'there is no auto commit, auto merge or assertion weakening path. autoCommit(), autoMerge() and weakenAssertion() always throw ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN; the corresponding HTTP routes always return 403. High-risk review and landing are human-only (ATS-409/ATS-408 boundary).',
    writePolicy:
      'this layer is pure in-memory: no file writes, no child processes, no network calls; a static guard scans server/ai/assertion-guard/** with an --inject negative control.',
  };
}
