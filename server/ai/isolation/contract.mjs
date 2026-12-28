/**
 * ATS-415 ｜ ai-isolation-policy/v1 契约常量、规范化 JSON、SHA-256 与脱敏工具。
 *
 * 纯内存核心仅依赖 node:crypto：禁止 node:fs / node:child_process / 网络。
 * 真实宿主能力探测与注入 runner 只存在于工具探针与 IT 层。
 */
import { createHash } from 'node:crypto';

export const ISOLATION_POLICY_CONTRACT_VERSION = 'ai-isolation-policy/v1';

export const ISOLATION_POLICY_ERROR_CODES = Object.freeze([
  'ISOLATION_REQUIRED_UNAVAILABLE',
  'ISOLATION_POLICY_REQUEST_INVALID',
  'ISOLATION_POLICY_CLASSIFY_INVALID',
  'ISOLATION_POLICY_PLAN_INVALID',
  'ISOLATION_POLICY_RUNNER_UNAVAILABLE',
  'ISOLATION_POLICY_EVIDENCE_INVALID',
  'ISOLATION_POLICY_BYPASS_FORBIDDEN',
  'ISOLATION_POLICY_BODY_TOO_LARGE',
  'ISOLATION_POLICY_INTERNAL_ERROR',
  'INVALID_REQUEST_BODY',
  'METHOD_NOT_ALLOWED',
  'NOT_FOUND',
]);

export const ISOLATION_BODY_LIMIT = 1024 * 1024;
export const ISOLATION_TRUST_LEVELS = Object.freeze(['trusted', 'unknown', 'untrusted']);
export const TRUST_TIERS = Object.freeze({ trusted: 'T2', unknown: 'T1', untrusted: 'T0' });
export const TRUSTED_SOURCES = Object.freeze(['local-trusted', 'verified-requirement-import']);
export const TRUSTED_GIT_REMOTES = Object.freeze([
  'https://github.com/UlyssesLeoLee/ICHOR.git',
  'git@github.com:UlyssesLeoLee/ICHOR.git',
]);
export const ISOLATION_KINDS = Object.freeze(['docker', 'vm']);
export const ISOLATION_DECISIONS = Object.freeze(['allow-local', 'require-isolation', 'block']);
export const HANDLER_ROUTES = Object.freeze([
  'GET /api/isolation/contract',
  'POST /api/isolation/classify',
  'POST /api/isolation/plan',
  'POST /api/isolation/execute',
  'POST /api/isolation/bypass',
  'POST /api/isolation/force-local',
]);

const WIN_ABS_RE = /(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\s"',;<>()[\]{}]*/g;
const UNC_ABS_RE = /(?:\\\\[^\s"',;<>()[\]{}]+\\[^\s"',;<>()[\]{}]*)/g;
const POSIX_ABS_RE = /(?<![:/\w.])\/(?!api\/)[A-Za-z0-9_.+-]+(?:\/[A-Za-z0-9_.+-]+)*/g;

/** 确定性 JSON（键按字典序排序）；不含时钟、随机或路径。 */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

export function sha256Hex(input) {
  const text = typeof input === 'string' ? input : canonicalJson(input);
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function fail(code, message) {
  const e = new Error(message);
  e.code = code;
  throw e;
}

export function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 检测文本是否包含绝对路径（盘符、UNC、POSIX 绝对路径）；/api/ 路由与 URL 不算。 */
export function containsAbsolutePath(text) {
  const s = String(text ?? '');
  return WIN_ABS_RE.test(s) || UNC_ABS_RE.test(s) || POSIX_ABS_RE.test(s);
}

/** 抹除绝对路径，用于结构化错误与响应的最后一道脱敏。 */
export function redactText(text) {
  return String(text ?? '')
    .replace(WIN_ABS_RE, '[REDACTED]')
    .replace(UNC_ABS_RE, '[REDACTED]')
    .replace(POSIX_ABS_RE, '[REDACTED]');
}

export function redactJson(obj) {
  return redactText(JSON.stringify(obj));
}

/** 校验并冻结 runner 的证据引用；任何绝对路径都使证据失效。 */
export function sanitizeEvidenceRefs(refs) {
  if (!Array.isArray(refs) || refs.length === 0 || refs.length > 32) return null;
  const out = [];
  for (const ref of refs) {
    if (!isPlainObject(ref)) return null;
    const { kind, label, value, source } = ref;
    for (const field of [kind, label, value, source]) {
      if (typeof field !== 'string' || !field.trim() || field.length > 256) return null;
      if (containsAbsolutePath(field)) return null;
    }
    out.push(Object.freeze({ kind, label, value, source }));
  }
  return Object.freeze(out);
}

/** 无绝对路径、无密钥的契约描述。 */
export function describeIsolationPolicyContract() {
  return Object.freeze({
    contract: ISOLATION_POLICY_CONTRACT_VERSION,
    errorCodes: ISOLATION_POLICY_ERROR_CODES,
    trustTiers: TRUST_TIERS,
    trustedSources: TRUSTED_SOURCES,
    trustedGitRemotes: TRUSTED_GIT_REMOTES,
    decisions: ISOLATION_DECISIONS,
    isolationKinds: ISOLATION_KINDS,
    isolationRequirements: Object.freeze({
      available: true,
      verified: true,
      imagePolicy: Object.freeze({ nonPrivileged: true, readOnly: true }),
      execution: 'injected-runner-only',
    }),
    bodyLimitBytes: ISOLATION_BODY_LIMIT,
    routes: HANDLER_ROUTES,
    bypassForbidden: true,
    pureCoreOnlyCrypto: true,
  });
}
