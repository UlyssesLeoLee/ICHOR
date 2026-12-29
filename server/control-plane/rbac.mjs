/**
 * ATS-508 ｜ RBAC（Viewer/Editor/Executor/Admin）与哈希链审计（ai-rbac-audit/v1）
 *
 * 纯核心（仅 node:crypto）：默认拒绝的分级权限矩阵 + 任意变更必须带人工
 * 署名的 SHA-256 哈希链审计。审计链以 canonicalJson 序列化事件，prev/digest
 * 逐条相扣；任何篡改、删条或插入都会在 verify() 中显式报错，不静默修复。
 */
import crypto from 'node:crypto';

export const ROLES = Object.freeze(['Viewer', 'Editor', 'Executor', 'Admin']);

export const ACTIONS = Object.freeze([
  'project:read', 'project:create', 'project:update',
  'job:read', 'job:dispatch', 'job:cancel', 'job:result',
  'run:execute',
  'evidence:read', 'evidence:export',
  'secret:read_ref', 'secret:write',
  'node:read', 'node:bind',
  'audit:read', 'policy:update', 'plugin:install',
]);

const READ_ONLY = [
  'project:read', 'job:read', 'evidence:read', 'node:read', 'audit:read',
];
const EDITOR = [...READ_ONLY, 'project:create', 'project:update', 'evidence:export', 'secret:read_ref'];
const EXECUTOR = [...EDITOR, 'job:dispatch', 'job:cancel', 'job:result', 'run:execute'];
const ADMIN = [...EXECUTOR, 'node:bind', 'secret:write', 'policy:update', 'plugin:install'];

export const MATRIX = Object.freeze({
  Viewer: new Set(READ_ONLY),
  Editor: new Set(EDITOR),
  Executor: new Set(EXECUTOR),
  Admin: new Set(ADMIN),
});

export const FORBIDDEN_ACTIONS = Object.freeze(['autoCommit', 'autoMerge', 'release', 'bypass']);
const AI_ACTOR = /^(?:ai:|auto:|system:auto|bot:)/i;
const TENANT_RE = /^ten_[A-Za-z0-9_-]{1,64}$/;
const GENESIS = '0'.repeat(64);

export const canonicalJson = (value) => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
};

const digest = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

/**
 * Authorize one action. Tenant mismatch and unknown role/action are always
 * denied; no permission is inferred from an unrecognised role.
 */
export function authorize({
  role,
  action,
  sessionTenantId,
  resourceTenantId,
  actor,
  now = () => new Date().toISOString(),
} = {}) {
  if (FORBIDDEN_ACTIONS.includes(action) || (typeof action === 'string' && FORBIDDEN_ACTIONS.some((a) => action.includes(a)))) {
    return { ok: false, code: 'REMOTE_POLICY_REJECTED', reason: 'forbidden_auto_action' };
  }
  if (typeof sessionTenantId !== 'string' || !TENANT_RE.test(sessionTenantId)) {
    return { ok: false, code: 'REMOTE_TENANT_REQUIRED', reason: 'session_without_tenant' };
  }
  if (resourceTenantId !== undefined && resourceTenantId !== sessionTenantId) {
    return { ok: false, code: 'REMOTE_TENANT_MISMATCH', reason: 'cross_tenant_resource' };
  }
  const grants = MATRIX[role];
  if (!grants || !grants.has(action)) {
    return { ok: false, code: 'REMOTE_ROLE_FORBIDDEN', reason: `role=${String(role)} lacks ${String(action)}` };
  }
  // Mutating operations require a named human actor; AI identities and
  // anonymous/system actors are never allowed to sign a mutation.
  const mutating = !READ_ONLY.includes(action);
  if (mutating && (typeof actor !== 'string' || actor.trim().length < 2 || AI_ACTOR.test(actor))) {
    return { ok: false, code: 'REMOTE_POLICY_REJECTED', reason: 'human_actor_required' };
  }
  return { ok: true, role, action, tenantId: sessionTenantId, at: now() };
}

/** Create a tamper-evident audit chain with an injected event sink. */
export function createAuditChain({
  sink = [],
  now = () => new Date().toISOString(),
  genesis = GENESIS,
} = {}) {
  if (!sink || !Array.isArray(sink)) throw new TypeError('sink must be an array');
  function append(event) {
    if (!event || typeof event !== 'object' || Array.isArray(event)) {
      return { ok: false, reason: 'invalid_event' };
    }
    const action = String(event.action || '');
    if (FORBIDDEN_ACTIONS.some((a) => action.includes(a)) || event.autoCommit || event.autoMerge || event.bypass) {
      return { ok: false, reason: 'forbidden_auto_action' };
    }
    const prev = sink.length ? sink[sink.length - 1].digest : genesis;
    const entry = {
      seq: sink.length + 1,
      at: now(),
      tenantId: event.tenantId,
      actor: event.actor,
      role: event.role,
      action,
      resource: event.resource,
      outcome: event.outcome || 'allowed',
      reason: event.reason,
      prev,
    };
    if (typeof entry.actor === 'string' && AI_ACTOR.test(entry.actor)) {
      return { ok: false, reason: 'ai_actor_forbidden_in_audit' };
    }
    const { prev: _p, digest: _d, seq: _s, at: _a, ...core } = entry;
    entry.digest = digest(canonicalJson(core) + `|${prev}|${entry.seq}|${entry.at}`);
    sink.push(entry);
    return { ok: true, entry };
  }

  function verify() {
    let prev = genesis;
    for (let i = 0; i < sink.length; i++) {
      const e = sink[i];
      if (!e || e.seq !== i + 1 || e.prev !== prev) return { ok: false, seq: i + 1, reason: 'broken_prev' };
      const { prev: _p, digest: recorded, seq: _s, at, ...core } = e;
      const expected = digest(canonicalJson(core) + `|${prev}|${e.seq}|${at}`);
      if (recorded !== expected) return { ok: false, seq: e.seq, reason: 'digest_mismatch' };
      prev = recorded;
    }
    return { ok: true, count: sink.length, head: prev };
  }

  function list({ tenantId, limit = 200 } = {}) {
    return sink.filter((e) => tenantId === undefined || e.tenantId === tenantId)
      .slice(-Math.max(0, Math.min(limit, sink.length)));
  }

  return { append, verify, list, sink };
}
