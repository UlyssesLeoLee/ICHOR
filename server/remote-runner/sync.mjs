/**
 * ATS-510 ｜ 本地→远端元数据同步与冲突解决（ai-local-first-sync/v1）
 *
 * 纯核心（仅 node:crypto）：只同步元数据（用例元数据/运行元数据/结果/备注），
 * Git 脚本正文绝不双写；断网编辑进入离线队列，重连按序重放；三方比较
 * (base, local, remote) 检测并发修改，冲突显式报 `SYNC_CONFLICT` 并保留
 * 三个快照，须由人工署名 + 显式确认令牌解决，不静默覆盖。
 */
import crypto from 'node:crypto';

const METADATA_KINDS = new Set(['case_meta', 'run_meta', 'result_meta', 'note']);
const AI_ACTOR = /^(?:ai:|auto:|bot:|system:auto)/i;
const UID_RE = /^[A-Za-z0-9._:-]{1,160}$/;

const fail = (code, reason, details = {}) => {
  const e = new Error(`${code}: ${reason}`);
  e.code = code;
  e.details = details;
  throw e;
};
const stable = (v) => {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
};
const equalFields = (a, b) => stable(a ?? {}) === stable(b ?? {});
const requireHuman = (actor) => {
  if (typeof actor !== 'string' || actor.trim().length < 2 || AI_ACTOR.test(actor)) {
    fail('REMOTE_POLICY_REJECTED', 'human_actor_required');
  }
  return actor;
};

/** A metadata replica with an offline operation queue and conflict ledger. */
export function createSyncReplica({ replicaId, now = () => new Date().toISOString() } = {}) {
  if (typeof replicaId !== 'string' || !replicaId) throw new TypeError('replicaId is required');
  const records = new Map();   // uid -> {uid, kind, fields, rev, updatedAt, updatedBy}
  const bases = new Map();     // uid -> fields snapshot at local edit base
  const offline = [];          // ops made while disconnected
  const conflicts = new Map(); // uid -> {base, local, remote, ...}
  const audit = [];
  let connected = true;

  const snapshot = (uid) => {
    const r = records.get(uid);
    return r ? { uid, kind: r.kind, fields: structuredClone(r.fields), rev: r.rev, updatedAt: r.updatedAt, updatedBy: r.updatedBy } : null;
  };

  function put({ uid, kind, fields, baseRev, actor, offline: isOffline = false } = {}) {
    if (!UID_RE.test(uid || '')) fail('REMOTE_POLICY_REJECTED', 'invalid_uid');
    if (!METADATA_KINDS.has(kind)) fail('REMOTE_POLICY_REJECTED', 'script_body_never_double_written');
    requireHuman(actor);
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) fail('REMOTE_POLICY_REJECTED', 'invalid_fields');
    const current = records.get(uid);
    if (current && current.kind !== kind) fail('REMOTE_POLICY_REJECTED', 'kind_mismatch');
    const expectedRev = baseRev === undefined ? (current?.rev || 0) : baseRev;
    if (current && expectedRev !== current.rev) {
      // Detect conflict before applying a stale edit.
      const conflict = {
        uid, kind, code: 'SYNC_CONFLICT',
        base: bases.get(uid) ?? null,
        local: { fields: structuredClone(fields), baseRev: expectedRev, actor },
        remote: snapshot(uid),
        detectedAt: now(),
      };
      conflicts.set(uid, conflict);
      audit.push({ at: now(), actor, action: 'sync.conflict', uid, code: 'SYNC_CONFLICT' });
      return { ok: false, code: 'SYNC_CONFLICT', conflict };
    }
    bases.set(uid, structuredClone(current ? current.fields : {}));
    const next = {
      uid, kind, fields: structuredClone(fields), rev: expectedRev + 1,
      updatedAt: now(), updatedBy: actor, replicaId,
    };
    records.set(uid, next);
    if (isOffline || !connected) offline.push({ uid, kind, fields: structuredClone(fields), baseRev: expectedRev, actor });
    audit.push({ at: now(), actor, action: 'metadata.put', uid, rev: next.rev });
    return { ok: true, record: snapshot(uid) };
  }

  function setConnected(value) {
    connected = Boolean(value);
    return { ok: true, connected, pending: offline.length };
  }

  /**
   * Apply an inbound remote op. Convergent identical edits are absorbed;
   * concurrent divergent edits surface a conflict requiring manual resolution.
   */
  function applyRemote({ uid, kind, fields, rev, actor } = {}) {
    if (!METADATA_KINDS.has(kind)) fail('REMOTE_POLICY_REJECTED', 'script_body_never_double_written');
    requireHuman(actor);
    const current = records.get(uid);
    if (current && equalFields(current.fields, fields)) {
      return { ok: true, converged: true, record: snapshot(uid) };
    }
    // A pending offline edit must never be silently clobbered by an inbound
    // remote version: surface the conflict and keep the local record intact.
    if (current && offline.some((op) => op.uid === uid)) {
      const conflict = {
        uid, kind, code: 'SYNC_CONFLICT',
        base: bases.get(uid) ?? null,
        local: snapshot(uid),
        remote: { fields: structuredClone(fields), rev, actor },
        detectedAt: now(),
      };
      conflicts.set(uid, conflict);
      audit.push({ at: now(), actor, action: 'sync.conflict', uid, code: 'SYNC_CONFLICT' });
      return { ok: false, code: 'SYNC_CONFLICT', conflict };
    }
    if (current && rev <= current.rev && !equalFields(current.fields, fields)) {
      const conflict = {
        uid, kind, code: 'SYNC_CONFLICT',
        base: bases.get(uid) ?? null,
        local: snapshot(uid),
        remote: { fields: structuredClone(fields), rev, actor },
        detectedAt: now(),
      };
      conflicts.set(uid, conflict);
      return { ok: false, code: 'SYNC_CONFLICT', conflict };
    }
    bases.set(uid, current ? structuredClone(current.fields) : {});
    const next = {
      uid, kind, fields: structuredClone(fields), rev: Math.max(rev, current?.rev || 0),
      updatedAt: now(), updatedBy: actor, replicaId: 'remote',
    };
    records.set(uid, next);
    return { ok: true, converged: false, record: snapshot(uid) };
  }

  /** Replay queued offline ops in order after reconnect. */
  function drainOffline({ onRemote } = {}) {
    if (!connected) fail('REMOTE_RUNNER_UNREACHABLE', 'still_disconnected');
    const applied = [];
    const failed = [];
    while (offline.length) {
      const op = offline[0];
      if (conflicts.has(op.uid)) {
        failed.push({ uid: op.uid, code: 'SYNC_CONFLICT' });
        break;
      }
      offline.shift();
      const current = records.get(op.uid);
      const delivered = { ...op, rev: (current?.rev || op.baseRev + 1) };
      applied.push(op.uid);
      if (typeof onRemote === 'function') onRemote(delivered);
    }
    return { ok: failed.length === 0, applied, failed, pending: offline.length };
  }

  /** Resolve a surfaced conflict with explicit human confirmation. */
  function resolveConflict({ uid, resolution, mergedFields, actor, confirmToken } = {}) {
    const conflict = conflicts.get(uid);
    if (!conflict) fail('REMOTE_RESOURCE_NOT_FOUND', 'no_conflict_for_uid');
    requireHuman(actor);
    if (confirmToken !== `resolve:${uid}:${actor}`) fail('REMOTE_POLICY_REJECTED', 'confirm_token_required');
    if (!['local', 'remote', 'manual'].includes(resolution)) fail('REMOTE_POLICY_REJECTED', 'invalid_resolution');
    let fields;
    if (resolution === 'local') fields = conflict.local.fields;
    else if (resolution === 'remote') fields = conflict.remote.fields;
    else {
      if (!mergedFields || typeof mergedFields !== 'object' || Array.isArray(mergedFields)) {
        fail('REMOTE_POLICY_REJECTED', 'invalid_merged_fields');
      }
      fields = mergedFields;
    }
    const current = records.get(uid);
    const rev = (current?.rev || conflict.local?.rev || 0) + 1;
    const next = {
      uid, kind: conflict.kind, fields: structuredClone(fields), rev,
      updatedAt: now(), updatedBy: actor, replicaId,
      resolution, conflictDigest: crypto.createHash('sha256').update(stable(conflict)).digest('hex'),
    };
    records.set(uid, next);
    bases.set(uid, structuredClone(fields));
    conflicts.delete(uid);
    // Queued offline ops for this uid are superseded by the human resolution.
    for (let i = offline.length - 1; i >= 0; i--) if (offline[i].uid === uid) offline.splice(i, 1);
    audit.push({ at: now(), actor, action: 'sync.conflict.resolved', uid, resolution, rev });
    return { ok: true, record: snapshot(uid) };
  }

  return {
    put, setConnected, applyRemote, drainOffline, resolveConflict,
    snapshot, get conflicts() { return [...conflicts.values()]; },
    get offlineOps() { return [...offline]; },
    get audit() { return [...audit]; },
    records,
  };
}
