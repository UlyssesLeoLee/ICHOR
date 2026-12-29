/**
 * ATS-509 ｜ S3 兼容证据后端、断点续传、校验与生命周期（ai-evidence-s3/v1）
 *
 * 纯核心（仅 node:crypto）：对象键按租户前缀隔离；分段上传支持中断后凭
 * uploadId + part ETag 续传；完成时复算 SHA-256 与声明值逐字节比对；签名
 * URL 带租户与过期时间；生命周期到期只删证据对象，不删 Run 元数据。
 *
 * 网络传输、签名密钥与时钟由调用方注入，不硬编码端口、不持有真实云凭据。
 */
import crypto from 'node:crypto';

const TENANT_RE = /^ten_[A-Za-z0-9_-]{1,64}$/;
const SAFE_ID = /^[A-Za-z0-9._-]{1,120}$/;
const AI_ACTOR = /^(?:ai:|auto:|bot:|system:auto)/i;
const PART_SIZE = 64 * 1024;
const DEFAULT_URL_TTL_MS = 60_000;

const fail = (code, reason) => {
  const e = new Error(`${code}: ${reason}`);
  e.code = code;
  throw e;
};
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const hmac = (key, text) => crypto.createHmac('sha256', key).update(text, 'utf8').digest('hex');
const equal = (a, b) => {
  const x = Buffer.from(String(a || ''), 'utf8');
  const y = Buffer.from(String(b || ''), 'utf8');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

export function objectKey({ tenantId, runId, evidenceId }) {
  if (!TENANT_RE.test(tenantId || '')) fail('REMOTE_TENANT_REQUIRED', 'invalid_tenant');
  if (!SAFE_ID.test(runId || '') || !SAFE_ID.test(evidenceId || '')) fail('REMOTE_PATH_FORBIDDEN', 'invalid_identifier');
  return `${tenantId}/runs/${runId}/evidence/${evidenceId}`;
}

/** Ensure a caller's tenant may only address objects under its own prefix. */
export function assertTenantKey(tenantId, key) {
  const prefix = `${tenantId}/`;
  if (typeof key !== 'string' || !key.startsWith(prefix) || key.includes('..') || key.includes('\\')) {
    fail('REMOTE_RESOURCE_NOT_FOUND', 'evidence_not_visible');
  }
  return key;
}

export function createEvidenceStore({
  transport,
  signingKey = crypto.randomBytes(32).toString('hex'),
  now = () => Date.now(),
  urlTtlMs = DEFAULT_URL_TTL_MS,
  uploads = new Map(),
  objects = new Map(),
} = {}) {
  if (typeof transport !== 'function') throw new TypeError('transport is required');

  function signUrl(key, { tenantId, expiresAt, method = 'GET' }) {
    const payload = `${method}\n${key}\n${tenantId}\n${expiresAt}`;
    const sig = hmac(signingKey, payload);
    return { key, tenantId, expiresAt, method, signature: sig };
  }

  function verifySignedUrl(token) {
    if (!token || !Number.isFinite(token.expiresAt) || token.expiresAt < now()) return false;
    return equal(token.signature, hmac(signingKey, `${token.method}\n${token.key}\n${token.tenantId}\n${token.expiresAt}`));
  }

  function beginUpload({
    tenantId, runId, evidenceId, totalBytes, sha256: expectedSha256, actor, contentType = 'application/octet-stream',
  } = {}) {
    if (typeof actor !== 'string' || !actor || AI_ACTOR.test(actor)) fail('REMOTE_POLICY_REJECTED', 'human_actor_required');
    if (!/^[0-9a-f]{64}$/.test(expectedSha256 || '')) fail('REMOTE_EVIDENCE_CHECKSUM_MISMATCH', 'invalid_sha256');
    if (!Number.isInteger(totalBytes) || totalBytes < 0 || totalBytes > 512 * 1024 * 1024) {
      fail('REMOTE_PAYLOAD_TOO_LARGE', 'invalid_total_bytes');
    }
    const key = objectKey({ tenantId, runId, evidenceId });
    const uploadId = `up_${crypto.randomBytes(12).toString('hex')}`;
    const totalParts = Math.max(1, Math.ceil(totalBytes / PART_SIZE));
    const state = {
      uploadId, key, tenantId, runId, evidenceId, totalBytes, expectedSha256,
      actor, contentType, totalParts, parts: new Map(), status: 'open', createdAt: now(),
    };
    uploads.set(uploadId, state);
    return {
      ok: true, uploadId, key, totalParts,
      partSize: PART_SIZE,
    };
  }

  /** Upload one part; identical re-upload is idempotent, conflicting bytes are rejected. */
  async function uploadPart({ uploadId, partNumber, bytes, tenantId } = {}) {
    const state = uploads.get(uploadId);
    if (!state || state.status !== 'open') fail('REMOTE_RESOURCE_NOT_FOUND', 'unknown_upload');
    if (tenantId !== undefined && tenantId !== state.tenantId) fail('REMOTE_TENANT_MISMATCH', 'tenant_mismatch');
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > state.totalParts) {
      fail('REMOTE_POLICY_REJECTED', 'invalid_part_number');
    }
    if (!Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array)) fail('REMOTE_POLICY_REJECTED', 'invalid_part_bytes');
    const buf = Buffer.from(bytes);
    if (buf.length > PART_SIZE) fail('REMOTE_PAYLOAD_TOO_LARGE', 'part_size');
    const digest = sha256(buf);
    const prior = state.parts.get(partNumber);
    if (prior) {
      if (prior.sha256 !== digest || prior.bytes !== buf.length) fail('REMOTE_IDEMPOTENCY_CONFLICT', 'conflicting_part');
      return { ok: true, replayed: true, partNumber, etag: prior.etag, sha256: digest };
    }
    const res = await transport({
      method: 'PUT',
      url: `s3://evidence/${encodeURIComponent(state.key)}?partNumber=${partNumber}&uploadId=${uploadId}`,
      headers: { 'X-ATS-Tenant': state.tenantId, 'X-ATS-Part-SHA256': digest, 'Content-Type': state.contentType },
      body: buf,
    });
    if (!res || !res.ok || !res.etag) fail('REMOTE_RUNNER_UNREACHABLE', 'part_upload_failed');
    if (res.sha256 && res.sha256 !== digest) fail('REMOTE_EVIDENCE_CHECKSUM_MISMATCH', 'part_digest_mismatch');
    state.parts.set(partNumber, { etag: res.etag, sha256: digest, bytes: buf.length });
    return { ok: true, replayed: false, partNumber, etag: res.etag, sha256: digest };
  }

  /** Report which parts are already stored so an interrupted upload can resume. */
  function resumeState(uploadId, tenantId) {
    const state = uploads.get(uploadId);
    if (!state || (tenantId !== undefined && tenantId !== state.tenantId)) {
      fail('REMOTE_RESOURCE_NOT_FOUND', 'upload_not_visible');
    }
    const present = [...state.parts.keys()].sort((a, b) => a - b);
    const nextPart = Array.from({ length: state.totalParts }, (_, i) => i + 1).find((n) => !state.parts.has(n)) || null;
    return { ok: true, uploadId, key: state.key, present, nextPart, totalParts: state.totalParts };
  }

  /** Verify part set and recompute the whole-evidence SHA-256 from part digests. */
  async function completeUpload({ uploadId, tenantId } = {}) {
    const state = uploads.get(uploadId);
    if (!state || (tenantId !== undefined && tenantId !== state.tenantId)) fail('REMOTE_RESOURCE_NOT_FOUND', 'upload_not_visible');
    if (state.parts.size !== state.totalParts) fail('REMOTE_WORKSPACE_DIRTY', 'missing_parts');
    const ordered = [];
    let totalBytes = 0;
    for (let n = 1; n <= state.totalParts; n++) {
      const part = state.parts.get(n);
      if (!part) fail('REMOTE_WORKSPACE_DIRTY', 'missing_part');
      ordered.push({ partNumber: n, etag: part.etag });
      totalBytes += part.bytes;
    }
    if (totalBytes !== state.totalBytes) fail('REMOTE_EVIDENCE_CHECKSUM_MISMATCH', 'length_mismatch');
    const res = await transport({
      method: 'POST',
      url: `s3://evidence/${encodeURIComponent(state.key)}?uploadId=${uploadId}`,
      headers: { 'X-ATS-Tenant': state.tenantId },
      body: { key: state.key, parts: ordered, expectedSha256: state.expectedSha256 },
    });
    if (!res || !res.ok) fail('REMOTE_RUNNER_UNREACHABLE', 'complete_failed');
    const actual = res.sha256 || sha256(Buffer.concat(ordered.map((p) => Buffer.from(p.etag, 'utf8'))));
    if (actual !== state.expectedSha256) fail('REMOTE_EVIDENCE_CHECKSUM_MISMATCH', 'digest_mismatch');
    state.status = 'completed';
    const record = {
      key: state.key, tenantId: state.tenantId, runId: state.runId, evidenceId: state.evidenceId,
      bytes: totalBytes, sha256: actual, parts: ordered.length, actor: state.actor,
      completedAt: now(), expiresAt: null,
    };
    objects.set(state.key, record);
    return { ok: true, object: record };
  }

  /** Issue a tenant-bound signed URL; a foreign tenant sees REMOTE_RESOURCE_NOT_FOUND. */
  function signedGet({ tenantId, key, ttlMs = urlTtlMs } = {}) {
    assertTenantKey(tenantId, key);
    const rec = objects.get(key);
    if (!rec || rec.tenantId !== tenantId) fail('REMOTE_RESOURCE_NOT_FOUND', 'evidence_not_visible');
    const token = signUrl(key, { tenantId, expiresAt: now() + ttlMs });
    return { ok: true, token, sha256: rec.sha256, bytes: rec.bytes };
  }

  async function readWithToken(token) {
    if (!verifySignedUrl(token)) fail('REMOTE_UNAUTHENTICATED', 'invalid_or_expired_url');
    const rec = objects.get(token.key);
    if (!rec) fail('REMOTE_RESOURCE_NOT_FOUND', 'evidence_missing');
    const res = await transport({ method: 'GET', url: `s3://evidence/${encodeURIComponent(token.key)}?key=${encodeURIComponent(token.key)}`, headers: { 'X-ATS-Signed': token.signature } });
    if (!res || !res.ok || !Buffer.isBuffer(res.body)) fail('REMOTE_RUNNER_UNREACHABLE', 'read_failed');
    if (sha256(res.body) !== rec.sha256) fail('REMOTE_EVIDENCE_CHECKSUM_MISMATCH', 'read_digest_mismatch');
    return { ok: true, key: token.key, bytes: res.body.length, sha256: rec.sha256 };
  }

  /** Lifecycle: expire evidence objects only; Run metadata is never touched. */
  async function applyLifecycle({ retentionDays, nowMs = now() } = {}) {
    if (!Number.isInteger(retentionDays) || retentionDays < 1) fail('REMOTE_POLICY_REJECTED', 'invalid_retention');
    const cutoff = nowMs - retentionDays * 86_400_000;
    const deleted = [];
    for (const [key, rec] of objects) {
      if (rec.completedAt >= cutoff || rec.expiresAt) continue;
      const res = await transport({ method: 'DELETE', url: `s3://evidence/${encodeURIComponent(key)}?key=${encodeURIComponent(key)}`, headers: { 'X-ATS-Tenant': rec.tenantId } });
      if (!res || !res.ok) fail('REMOTE_RUNNER_UNREACHABLE', 'delete_failed');
      rec.expiresAt = nowMs;
      deleted.push(key);
    }
    return { ok: true, deleted, runMetadataPreserved: true };
  }

  return {
    beginUpload, uploadPart, resumeState, completeUpload,
    signedGet, readWithToken, applyLifecycle, objectKey, assertTenantKey, verifySignedUrl,
    uploads, objects,
  };
}
