/**
 * ATS-503 ｜ Windows/Linux 节点注册与断线重连（ai-remote-node/v1）
 *
 * 纯核心（仅 node:crypto）：
 *   - 每个节点持有 Ed25519 密钥，注册时以服务端下发的挑战 nonce 签名；
 *   - 每次作业/心跳请求都带签名 + 时间戳 + 一次性 nonce，服务端常数时间
 *     验签并检查重放窗口；
 *   - 节点只接收服务端绑定到其租户的授权作业（租户不可由节点自报）；
 *   - 心跳超时判离线；重连时把该节点名下 leased/running 作业退回队列并
 *     重新绑定租户，使节点状态与队列一致。
 *
 * 不 import 本地 Bridge、不读文件、不硬编码端口；持久化与时钟由调用方注入。
 */
import crypto from 'node:crypto';

const NODE_ID = /^nod_[0-9a-f]{16}$/;
const TENANT_ID = /^ten_[A-Za-z0-9_-]{1,64}$/;
const DEFAULT_SKEW_MS = 120_000;
const DEFAULT_NONCE_TTL_MS = 300_000;
const DEFAULT_HEARTBEAT_TIMEOUT_MS = 900_000;
const DEFAULT_CAPS = Object.freeze(['playwright', 'wdio', 'git-worktree', 'evidence-s3']);

export const sign = (privateKey, message) => crypto.sign(null, Buffer.from(message, 'utf8'), privateKey).toString('base64url');
export const verifySig = (publicKey, message, signature) => {
  try {
    return crypto.verify(null, Buffer.from(message, 'utf8'), publicKey, Buffer.from(signature, 'base64url'));
  } catch {
    return false;
  }
};

/** Canonical signing input shared by client and server. */
export function signingInput({ nodeId, method, path, timestamp, nonce, bodyHash }) {
  return ['v1', nodeId, String(method).toUpperCase(), path, String(timestamp), nonce, bodyHash].join('\n');
}

export const stableJson = (value) => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableJson(value[k])}`).join(',')}}`;
};

export const bodyHashOf = (body) => crypto.createHash('sha256')
  .update(stableJson(body ?? {}), 'utf8').digest('hex');

/** Generate a local node identity (Ed25519) for an enrollment probe or agent. */
export function createNodeIdentity({ platform = process.platform, capabilities = [...DEFAULT_CAPS], seed } = {}) {
  const { publicKey, privateKey } = seed && Buffer.isBuffer(seed)
    ? (() => {
      const sk = crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
      return { publicKey: crypto.createPublicKey(sk), privateKey: sk };
    })()
    : crypto.generateKeyPairSync('ed25519');
  const publicKeyJwk = { ...publicKey.export({ format: 'jwk' }), alg: 'EdDSA', use: 'sig' };
  const nodeId = `nod_${crypto.createHash('sha256').update(publicKeyJwk.x, 'utf8').digest('hex').slice(0, 16)}`;
  return { nodeId, platform, capabilities, publicKey, privateKey, publicKeyJwk };
}

/** Produce request headers for one signed node request. */
export function signRequest(identity, { method, path, body, timestamp = Date.now(), nonce = crypto.randomBytes(16).toString('hex') }) {
  const bodyHash = bodyHashOf(body);
  const input = signingInput({ nodeId: identity.nodeId, method, path, timestamp, nonce, bodyHash });
  return {
    'X-ATS-Node-Id': identity.nodeId,
    'X-ATS-Node-Timestamp': String(timestamp),
    'X-ATS-Node-Nonce': nonce,
    'X-ATS-Node-Signature': sign(identity.privateKey, input),
  };
}

/** Produce the dual signatures required for a credential rotation. */
export function signRotation(oldIdentity, newIdentity, challengeNonce) {
  return {
    oldSignature: sign(oldIdentity.privateKey,
      `rotate-old\n${oldIdentity.nodeId}\n${newIdentity.nodeId}\n${challengeNonce}`),
    newSignature: sign(newIdentity.privateKey,
      `rotate-new\n${oldIdentity.nodeId}\n${newIdentity.nodeId}\n${challengeNonce}`),
  };
}

/**
 * Node enrollment and request authentication registry.
 *
 * `store` holds node records; `challenges` holds one-time enrollment nonces;
 * `seenNonces` prevents signed-request replay. All are injectable Maps.
 */
export function createNodeRegistry({
  now = () => Date.now(),
  store = new Map(),
  challenges = new Map(),
  seenNonces = new Map(),
  maxSkewMs = DEFAULT_SKEW_MS,
  nonceTtlMs = DEFAULT_NONCE_TTL_MS,
  heartbeatTimeoutMs = DEFAULT_HEARTBEAT_TIMEOUT_MS,
  allowedPlatforms = ['win32', 'linux', 'darwin'],
} = {}) {
  const reject = (code, reason) => ({ ok: false, code, reason });
  const prune = (map, cutoff) => {
    for (const [k, v] of map) if (v.expiresAt !== undefined && v.expiresAt <= cutoff) map.delete(k);
  };

  function challenge(nodeId) {
    if (typeof nodeId !== 'string' || !NODE_ID.test(nodeId)) return reject('REMOTE_ENROLLMENT_TOKEN_INVALID', 'invalid_node_id');
    const known = store.get(nodeId);
    if (known?.revokedAt) return reject('REMOTE_ENROLLMENT_TOKEN_INVALID', 'node_revoked');
    prune(challenges, now());
    const nonce = crypto.randomBytes(24).toString('hex');
    challenges.set(nodeId, { nonce, expiresAt: now() + nonceTtlMs });
    return { ok: true, nodeId, nonce, issuedAt: now() };
  }

  function enroll({
    nodeId, tenantId, platform, capabilities, publicKeyJwk,
    challengeNonce, signature, actor,
  } = {}) {
    if (!NODE_ID.test(nodeId || '')) return reject('REMOTE_ENROLLMENT_TOKEN_INVALID', 'invalid_node_id');
    if (!TENANT_ID.test(tenantId || '')) return reject('REMOTE_TENANT_REQUIRED', 'invalid_tenant');
    if (!allowedPlatforms.includes(platform)) return reject('REMOTE_CAPABILITY_MISSING', 'unsupported_platform');
    if (!Array.isArray(capabilities) || capabilities.some((c) => typeof c !== 'string')) {
      return reject('REMOTE_POLICY_REJECTED', 'invalid_capabilities');
    }
    const pending = challenges.get(nodeId);
    if (!pending || pending.nonce !== challengeNonce || pending.expiresAt <= now()) {
      return reject('REMOTE_ENROLLMENT_TOKEN_INVALID', 'unknown_or_expired_challenge');
    }
    let publicKey;
    try {
      if (publicKeyJwk?.kty !== 'OKP' || publicKeyJwk?.crv !== 'Ed25519') {
        return reject('REMOTE_ENROLLMENT_TOKEN_INVALID', 'unsupported_key_type');
      }
      publicKey = crypto.createPublicKey({ key: publicKeyJwk, format: 'jwk' });
    } catch {
      return reject('REMOTE_ENROLLMENT_TOKEN_INVALID', 'unusable_public_key');
    }
    const message = `enroll\n${nodeId}\n${tenantId}\n${challengeNonce}`;
    if (!verifySig(publicKey, message, signature)) return reject('REMOTE_ENROLLMENT_TOKEN_INVALID', 'invalid_challenge_signature');
    const derivedNodeId = `nod_${crypto.createHash('sha256').update(publicKeyJwk.x, 'utf8').digest('hex').slice(0, 16)}`;
    if (derivedNodeId !== nodeId) return reject('REMOTE_ENROLLMENT_TOKEN_INVALID', 'key_node_mismatch');
    const existing = store.get(nodeId);
    if (existing && existing.revokedAt) return reject('REMOTE_ENROLLMENT_TOKEN_INVALID', 'node_revoked');
    if (existing && existing.tenantId !== tenantId) return reject('REMOTE_TENANT_MISMATCH', 'node_already_bound');
    if (typeof actor !== 'string' || !actor || /^(?:ai:|auto:|bot:)/i.test(actor)) {
      return reject('REMOTE_POLICY_REJECTED', 'human_actor_required');
    }
    challenges.delete(nodeId);
    const record = {
      nodeId, tenantId, platform, capabilities: [...capabilities],
      publicKeyJwk, enrolledBy: actor, enrolledAt: now(), lastSeenAt: now(),
      status: 'online', revokedAt: null, reconnectCount: existing ? existing.reconnectCount + 1 : 0,
    };
    store.set(nodeId, record);
    return { ok: true, node: record, reconnected: Boolean(existing) };
  }

  function verifyRequest({ headers = {}, method, path, body, nowMs = now() } = {}) {
    headers = lowerHeaders(headers);
    const nodeId = headers['x-ats-node-id'];
    const timestamp = Number(headers['x-ats-node-timestamp']);
    const nonce = headers['x-ats-node-nonce'];
    const signature = headers['x-ats-node-signature'];
    if (typeof nodeId !== 'string' || !NODE_ID.test(nodeId)) return reject('REMOTE_UNAUTHENTICATED', 'missing_node_id');
    const node = store.get(nodeId);
    if (!node || node.revokedAt) return reject('REMOTE_UNAUTHENTICATED', 'unknown_or_revoked_node');
    if (!Number.isFinite(timestamp) || Math.abs(nowMs - timestamp) > maxSkewMs) return reject('REMOTE_UNAUTHENTICATED', 'timestamp_out_of_window');
    if (typeof nonce !== 'string' || !/^[0-9a-f]{16,64}$/.test(nonce)) return reject('REMOTE_UNAUTHENTICATED', 'invalid_nonce');
    if (typeof signature !== 'string' || !signature) return reject('REMOTE_UNAUTHENTICATED', 'missing_signature');
    const key = `${nodeId}:${nonce}`;
    if (seenNonces.has(key)) return reject('REMOTE_UNAUTHENTICATED', 'replayed_nonce');
    prune(seenNonces, nowMs);
    const input = signingInput({ nodeId, method, path, timestamp, nonce, bodyHash: bodyHashOf(body) });
    let publicKey;
    try {
      publicKey = crypto.createPublicKey({ key: node.publicKeyJwk, format: 'jwk' });
    } catch {
      return reject('REMOTE_INTERNAL', 'corrupt_stored_key');
    }
    if (!verifySig(publicKey, input, signature)) return reject('REMOTE_UNAUTHENTICATED', 'invalid_request_signature');
    seenNonces.set(key, { expiresAt: nowMs + nonceTtlMs });
    node.lastSeenAt = nowMs;
    node.status = 'online';
    return { ok: true, node };
  }

  /**
   * Authenticate a pre-enrollment request (challenge / enroll) using the
   * public key supplied in the body. The node's identity must match the key,
   * and no node record is created or mutated here.
   */
  const lowerHeaders = (headers) => Object.fromEntries(
    Object.entries(headers || {}).map(([k, v]) => [String(k).toLowerCase(), v]));

  function verifyPreEnrollment({ headers = {}, method, path, body, nowMs = now() } = {}) {
    headers = lowerHeaders(headers);
    const nodeId = headers['x-ats-node-id'];
    const timestamp = Number(headers['x-ats-node-timestamp']);
    const nonce = headers['x-ats-node-nonce'];
    const signature = headers['x-ats-node-signature'];
    if (!NODE_ID.test(nodeId || '')) return reject('REMOTE_UNAUTHENTICATED', 'missing_node_id');
    if (!Number.isFinite(timestamp) || Math.abs(nowMs - timestamp) > maxSkewMs) return reject('REMOTE_UNAUTHENTICATED', 'timestamp_out_of_window');
    if (typeof nonce !== 'string' || !/^[0-9a-f]{16,64}$/.test(nonce)) return reject('REMOTE_UNAUTHENTICATED', 'invalid_nonce');
    const jwk = body && body.publicKeyJwk;
    if (!jwk || jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || typeof jwk.x !== 'string') {
      return reject('REMOTE_ENROLLMENT_TOKEN_INVALID', 'missing_public_key');
    }
    const derived = `nod_${crypto.createHash('sha256').update(jwk.x, 'utf8').digest('hex').slice(0, 16)}`;
    if (derived !== nodeId) return reject('REMOTE_ENROLLMENT_TOKEN_INVALID', 'key_node_mismatch');
    let publicKey;
    try { publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' }); } catch {
      return reject('REMOTE_ENROLLMENT_TOKEN_INVALID', 'unusable_public_key');
    }
    const input = signingInput({ nodeId, method, path, timestamp, nonce, bodyHash: bodyHashOf(body) });
    if (!verifySig(publicKey, input, signature)) return reject('REMOTE_UNAUTHENTICATED', 'invalid_request_signature');
    return { ok: true, nodeId, publicKeyJwk: jwk };
  }

  /**
   * Rotate an enrolled node's Ed25519 credential to a new key/identity while
   * keeping its tenant binding. The old key signs `rotate-old` proving
   * authority to retire it; the new key signs `rotate-new` proving possession.
   * Both signatures bind the same one-time challenge and both node ids.
   */
  function rotate({
    oldNodeId, newNodeId, tenantId, newPublicKeyJwk,
    challengeNonce, oldSignature, newSignature, actor, scheduler = null,
  } = {}) {
    const old = store.get(oldNodeId);
    if (!old || old.revokedAt) return reject('REMOTE_UNAUTHENTICATED', 'unknown_or_revoked_node');
    if (old.tenantId !== tenantId) return reject('REMOTE_TENANT_MISMATCH', 'node_tenant_mismatch');
    if (typeof actor !== 'string' || !actor || /^(?:ai:|auto:|bot:)/i.test(actor)) {
      return reject('REMOTE_POLICY_REJECTED', 'human_actor_required');
    }
    if (newPublicKeyJwk?.kty !== 'OKP' || newPublicKeyJwk?.crv !== 'Ed25519' || typeof newPublicKeyJwk?.x !== 'string') {
      return reject('REMOTE_ENROLLMENT_TOKEN_INVALID', 'unsupported_key_type');
    }
    const derived = `nod_${crypto.createHash('sha256').update(newPublicKeyJwk.x, 'utf8').digest('hex').slice(0, 16)}`;
    if (!NODE_ID.test(newNodeId || '') || derived !== newNodeId) {
      return reject('REMOTE_ENROLLMENT_TOKEN_INVALID', 'key_node_mismatch');
    }
    if (store.has(newNodeId)) return reject('REMOTE_ENROLLMENT_TOKEN_INVALID', 'new_node_already_exists');
    const pending = challenges.get(oldNodeId);
    if (!pending || pending.nonce !== challengeNonce || pending.expiresAt <= now()) {
      return reject('REMOTE_ENROLLMENT_TOKEN_INVALID', 'unknown_or_expired_challenge');
    }
    let oldKey, newKey;
    try {
      oldKey = crypto.createPublicKey({ key: old.publicKeyJwk, format: 'jwk' });
      newKey = crypto.createPublicKey({ key: newPublicKeyJwk, format: 'jwk' });
    } catch {
      return reject('REMOTE_INTERNAL', 'corrupt_stored_key');
    }
    const oldInput = `rotate-old\n${oldNodeId}\n${newNodeId}\n${challengeNonce}`;
    const newInput = `rotate-new\n${oldNodeId}\n${newNodeId}\n${challengeNonce}`;
    if (!verifySig(oldKey, oldInput, oldSignature)) return reject('REMOTE_ENROLLMENT_TOKEN_INVALID', 'invalid_old_key_signature');
    if (!verifySig(newKey, newInput, newSignature)) return reject('REMOTE_ENROLLMENT_TOKEN_INVALID', 'invalid_new_key_signature');
    challenges.delete(oldNodeId);
    old.revokedAt = now();
    old.status = 'rotated';
    old.rotatedTo = newNodeId;
    const record = {
      nodeId: newNodeId, tenantId: old.tenantId, platform: old.platform,
      capabilities: [...old.capabilities], publicKeyJwk: newPublicKeyJwk,
      enrolledBy: actor, enrolledAt: now(), lastSeenAt: now(),
      status: 'online', revokedAt: null, reconnectCount: old.reconnectCount,
      rotationCount: (old.rotationCount || 0) + 1, rotatedFrom: oldNodeId,
    };
    store.set(newNodeId, record);
    if (scheduler) scheduler.bindNode(newNodeId, tenantId);
    return { ok: true, node: record, previousNodeId: oldNodeId };
  }

  function heartbeat(nodeId, { at = now(), status = 'online' } = {}) {
    const node = store.get(nodeId);
    if (!node || node.revokedAt) return reject('REMOTE_UNAUTHENTICATED', 'unknown_or_revoked_node');
    node.lastSeenAt = at;
    node.status = status === 'draining' ? 'draining' : 'online';
    return { ok: true, node };
  }

  /**
   * Reconcile node online/offline state and the scheduler queue.
   * On disconnect/reconnect, jobs held by that node are requeued by the
   * injected scheduler so no job is stranded in `leased`/`running`.
   */
  function reconcile({ scheduler = null, at = now() } = {}) {
    const offline = [];
    const online = [];
    const requeued = [];
    for (const node of store.values()) {
      if (node.revokedAt) continue;
      const stale = at - node.lastSeenAt > heartbeatTimeoutMs;
      if (stale && node.status !== 'offline') {
        node.status = 'offline';
        offline.push(node.nodeId);
        if (scheduler) {
          const result = scheduler.releaseNode(node.nodeId, { tenantId: node.tenantId });
          const released = Array.isArray(result) ? result : (result?.released || []);
          for (const j of released) requeued.push(typeof j === 'string' ? j : (j.jobId || j));
          scheduler.bindNode(node.nodeId, node.tenantId);
        }
      } else if (!stale) {
        online.push(node.nodeId);
      }
    }
    return { ok: true, online, offline, requeued };
  }

  function revoke(nodeId, { actor, at = now(), scheduler = null } = {}) {
    const node = store.get(nodeId);
    if (!node) return reject('REMOTE_RESOURCE_NOT_FOUND', 'unknown_node');
    if (typeof actor !== 'string' || !actor || /^(?:ai:|auto:|bot:)/i.test(actor)) {
      return reject('REMOTE_POLICY_REJECTED', 'human_actor_required');
    }
    node.revokedAt = at;
    node.status = 'revoked';
    if (scheduler) scheduler.releaseNode(nodeId, { tenantId: node.tenantId });
    return { ok: true, node };
  }

  return {
    challenge, enroll, rotate, verifyRequest, verifyPreEnrollment, heartbeat, reconcile, revoke,
    store, challenges, seenNonces,
  };
}
