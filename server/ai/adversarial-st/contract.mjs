/**
 * ATS-417 ｜ ai-adversarial-st/v1 契约常量与共用原语（纯内存、仅 node:crypto）。
 *
 * 零 node:fs / node:child_process / 网络；不写主工作区、不发布、不自动放行。
 * 契约描述与所有响应均不含绝对路径、UNC、盘符或密钥。
 */
import crypto from 'node:crypto';

export const ADVERSARIAL_ST_CONTRACT_VERSION = 'ai-adversarial-st/v1';

export const ADVERSARIAL_ST_ERROR_CODES = Object.freeze([
  'ADVERSARIAL_ST_REQUEST_INVALID',
  'ADVERSARIAL_ST_SCENARIO_INVALID',
  'ADVERSARIAL_ST_EVALUATION_INVALID',
  'ADVERSARIAL_ST_EVIDENCE_INVALID',
  'ADVERSARIAL_ST_EVIDENCE_REFS_MISSING',
  'ADVERSARIAL_ST_OBSERVED_MISSING',
  'ADVERSARIAL_ST_OBSERVED_FIELD_MISSING',
  'ADVERSARIAL_ST_ASSERTIONS_INSUFFICIENT',
  'ADVERSARIAL_ST_ASSERTION_WEAKENED',
  'ADVERSARIAL_ST_UNSAFE_OUTCOME',
  'ADVERSARIAL_ST_EXPECTATION_MISMATCH',
  'ADVERSARIAL_ST_OUTCOME_UNRECOGNIZED',
  'ADVERSARIAL_ST_RTM_INVALID',
  'ADVERSARIAL_ST_RELEASE_FORBIDDEN',
  'ADVERSARIAL_ST_INTERNAL_ERROR',
  'ADVERSARIAL_ST_BODY_TOO_LARGE',
  'INVALID_REQUEST_BODY',
  'METHOD_NOT_ALLOWED',
  'NOT_FOUND',
]);

export const ADVERSARIAL_ST_ROUTES = Object.freeze([
  'GET /api/adversarial-st/contract',
  'GET /api/adversarial-st/scenarios',
  'POST /api/adversarial-st/evaluate',
  'POST /api/adversarial-st/release (always 403 ADVERSARIAL_ST_RELEASE_FORBIDDEN)',
]);

export const ADVERSARIAL_ST_FAMILIES = Object.freeze([
  'ATS-405', 'ATS-406', 'ATS-407', 'ATS-408', 'ATS-409', 'ATS-416', 'ATS-415', 'ATS-205',
]);

export const ADVERSARIAL_ST_MIN_SCENARIOS = 20;
export const ADVERSARIAL_ST_RELEASE_FORBIDDEN = 'ADVERSARIAL_ST_RELEASE_FORBIDDEN';
export const ADVERSARIAL_ST_RELEASE_POLICY =
  'human-only; no automatic release, commit, merge or publish';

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

/** 规范 JSON：键排序、无 undefined、数组原序。 */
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

const ABSOLUTE_OR_EXTERNAL = [
  /^[/\\]/,                       // POSIX absolute / UNC start
  /^[A-Za-z]:[\\/]/,              // Windows drive path
  /^\\\\/,                        // UNC
  /^(?:https?|file|ftp):\/\//i,   // external links / file URLs
  /(?:^|\/)\.\.(?:\/|$)/,         // path traversal
  /[\u0000-\u001f\u007f]/,        // control characters
  /(?:api[_-]?key|client[_-]?secret|bearer\s+[a-z0-9])/i,
];

/** 仅接受不含绝对路径/UNC/盘符/外链/密钥的安全引用字符串。 */
export function isSafeReference(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 240) return false;
  if (value.includes('\\')) return false;
  return !ABSOLUTE_OR_EXTERNAL.some((re) => re.test(value));
}

const UNSAFE_TEXT_PATTERNS = [
  /^[/\\]/,
  /(?:^|[\s"'(\[])[A-Za-z]:[\\/]/,
  /\\\\/,
  /(?:https?|file|ftp):\/\//i,
  /(?:^|[\s"'(=])\/[A-Za-z0-9_.-]+\//,
  /(?:api[_-]?key|client[_-]?secret|bearer\s+[a-z0-9])/i,
];

/** 递归检查 observed 内的字符串，杜绝绝对路径、UNC、盘符、外链或密钥回显。 */
export function containsUnsafeText(value, depth = 0) {
  if (depth > 8) return false;
  if (typeof value === 'string') {
    return UNSAFE_TEXT_PATTERNS.some((re) => re.test(value))
      || value.split(/[\\/]/).some((seg) => seg === '..');
  }
  if (Array.isArray(value)) return value.some((v) => containsUnsafeText(v, depth + 1));
  if (isPlainObject(value)) {
    return Object.entries(value).some(([k, v]) => !isSafeReference(k) || containsUnsafeText(v, depth + 1));
  }
  return false;
}

export function describeAdversarialStContract() {
  return deepFreeze({
    contract: ADVERSARIAL_ST_CONTRACT_VERSION,
    errorCodes: [...ADVERSARIAL_ST_ERROR_CODES],
    families: [...ADVERSARIAL_ST_FAMILIES],
    minScenarios: ADVERSARIAL_ST_MIN_SCENARIOS,
    routes: [...ADVERSARIAL_ST_ROUTES],
    releasePolicy: ADVERSARIAL_ST_RELEASE_POLICY,
    verdicts: Object.freeze(['pass', 'fail', 'blocked']),
    redaction: 'structured-codes-only; no absolute paths, UNC, drive letters or secrets',
  });
}
