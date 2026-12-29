/**
 * ATS-507 ｜ OIDC 登录、会话与撤销（ai-oidc-session/v1）
 *
 * 纯核心（仅 node:crypto）：
 *   - 验签仅接受 RSA PKCS#1 v1.5 (RS256) 与 ECDSA P-256 (ES256)，由 JWKS kid
 *     选出公钥；拒绝 none/HS256 与非允许 alg，避免算法混淆。
 *   - 校验 iss/aud/exp/nbf/iat/azp/nonce/子声明与最大令牌年龄。
 *   - 会话由本服务签发不透明 ID（不是 JWT），租户由服务端依据签发记录推导；
 *     支持查询、过期与显式撤销（人工署名），撤销立即生效。
 *
 * 本模块不发起任何网络请求、不读文件、不 import 本地 Bridge；JWKS 与存储
 * 均由调用方注入，因而可在真实本机回环 IdP 夹具上端到端实测。
 */
import crypto from 'node:crypto';

const B64URL = /^[A-Za-z0-9_-]+$/;
const ALGS = new Set(['RS256', 'ES256']);
const SUB_RE = /^[A-Za-z0-9._:@-]{1,128}$/;
const TENANT_RE = /^ten_[A-Za-z0-9_-]{1,64}$/;
const SESSION_ID_RE = /^ses_[0-9a-f]{32}$/;
const DEFAULT_TTL = 3600;
const DEFAULT_SKEW = 30;
const DEFAULT_MAX_AGE = 600;

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const sha256 = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

function parseJws(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((p) => !p || !B64URL.test(p))) return null;
  let header, payload;
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!header || typeof header !== 'object' || Array.isArray(header)) return null;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  return { header, payload, signingInput: `${parts[0]}.${parts[1]}`, signature: Buffer.from(parts[2], 'base64url') };
}

function publicKeyOf(jwk, alg) {
  if (!jwk || typeof jwk !== 'object') return null;
  if (jwk.alg !== undefined && jwk.alg !== alg) return null;
  if (alg === 'RS256' && jwk.kty !== 'RSA') return null;
  if (alg === 'ES256' && !(jwk.kty === 'EC' && jwk.crv === 'P-256')) return null;
  try {
    return crypto.createPublicKey({ key: jwk, format: 'jwk' });
  } catch {
    return null;
  }
}

function verifySignature(parsed, keys) {
  const { alg, kid, typ } = parsed.header;
  if (!ALGS.has(alg)) return { ok: false, reason: 'unsupported_alg' };
  if (typ !== undefined && String(typ).toLowerCase() !== 'jwt') return { ok: false, reason: 'invalid_typ' };
  if (typeof kid !== 'string' || !kid) return { ok: false, reason: 'missing_kid' };
  const candidates = Array.isArray(keys) ? keys : (keys && typeof keys === 'object' ? [keys] : []);
  for (const jwk of candidates) {
    if (jwk.kid !== kid) continue;
    const key = publicKeyOf(jwk, alg);
    if (!key) return { ok: false, reason: 'unusable_jwk' };
    let valid = false;
    try {
      valid = alg === 'RS256'
        ? crypto.verify('sha256', Buffer.from(parsed.signingInput, 'ascii'), key, parsed.signature)
        : crypto.verify('sha256', Buffer.from(parsed.signingInput, 'ascii'),
          { key, dsaEncoding: 'ieee-p1363' }, parsed.signature);
    } catch {
      valid = false;
    }
    return valid ? { ok: true } : { ok: false, reason: 'invalid_signature' };
  }
  return { ok: false, reason: 'unknown_kid' };
}

function validNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Verify an ID token against an injected JWKS set and policy.
 * Returns `{ok:true, claims}` or `{ok:false, reason}`; `reason` is audit-only.
 */
export function verifyIdToken(token, {
  keys,
  issuer,
  audience,
  clientId,
  requireNonce = false,
  expectedNonce,
  now = () => Math.floor(Date.now() / 1000),
  clockTolerance = DEFAULT_SKEW,
  maxAgeSeconds = DEFAULT_MAX_AGE,
} = {}) {
  if (typeof issuer !== 'string' || !issuer) return { ok: false, reason: 'issuer_not_configured' };
  if (typeof audience !== 'string' || !audience) return { ok: false, reason: 'audience_not_configured' };
  const parsed = parseJws(token);
  if (!parsed) return { ok: false, reason: 'malformed_jws' };
  const sig = verifySignature(parsed, keys);
  if (!sig.ok) return sig;
  const c = parsed.payload;
  const t = now();
  if (c.iss !== issuer) return { ok: false, reason: 'issuer_mismatch' };
  const aud = Array.isArray(c.aud) ? c.aud : (typeof c.aud === 'string' ? [c.aud] : []);
  if (!aud.includes(audience)) return { ok: false, reason: 'audience_mismatch' };
  if (aud.length > 1 && clientId && c.azp !== clientId) return { ok: false, reason: 'azp_mismatch' };
  if (!validNumber(c.exp) || c.exp <= t - clockTolerance) return { ok: false, reason: 'token_expired' };
  if (c.nbf !== undefined && (!validNumber(c.nbf) || c.nbf > t + clockTolerance)) return { ok: false, reason: 'token_not_yet_valid' };
  if (!validNumber(c.iat) || c.iat > t + clockTolerance || t - c.iat > maxAgeSeconds + clockTolerance) {
    return { ok: false, reason: 'token_age_invalid' };
  }
  if (typeof c.sub !== 'string' || !SUB_RE.test(c.sub)) return { ok: false, reason: 'invalid_subject' };
  if (requireNonce && (typeof c.nonce !== 'string' || !c.nonce)) return { ok: false, reason: 'missing_nonce' };
  if (expectedNonce !== undefined && c.nonce !== expectedNonce) return { ok: false, reason: 'nonce_mismatch' };
  return { ok: true, claims: c };
}

/**
 * Session manager with an injected Map-like store (persistence is never
 * hardcoded). Tenant membership is derived from the server-side claim map.
 */
export function createSessionManager({
  store = new Map(),
  tenantBySubject = new Map(),
  now = () => new Date().toISOString(),
  ttlSeconds = DEFAULT_TTL,
  newSessionId = () => `ses_${crypto.randomBytes(16).toString('hex')}`,
} = {}) {
  if (!store || typeof store.get !== 'function' || typeof store.set !== 'function') {
    throw new TypeError('store must implement get/set');
  }
  if (!(ttlSeconds > 0)) throw new TypeError('ttlSeconds must be positive');

  function issue(claims, tenantId, { actor = 'oidc', expiresAt } = {}) {
    if (typeof tenantId !== 'string' || !TENANT_RE.test(tenantId)) {
      return { ok: false, reason: 'tenant_not_mapped' };
    }
    const at = now();
    const expiresAtIso = expiresAt || new Date(Date.parse(at) + ttlSeconds * 1000).toISOString();
    const session = {
      sessionId: newSessionId(),
      subject: claims.sub,
      tenantId,
      issuer: claims.iss,
      issuedAt: at,
      expiresAt: expiresAtIso,
      revokedAt: null,
      issuedBy: String(actor || 'oidc'),
    };
    store.set(session.sessionId, session);
    return { ok: true, session };
  }

  function resolve(sessionId, { at = now() } = {}) {
    if (typeof sessionId !== 'string' || !SESSION_ID_RE.test(sessionId)) {
      return { ok: false, reason: 'invalid_session_id' };
    }
    const session = store.get(sessionId);
    if (!session || session.subject === undefined || session.tenantId === undefined) {
      return { ok: false, reason: 'unknown_session' };
    }
    if (session.revokedAt || session.revoked === true) return { ok: false, reason: 'session_revoked' };
    if (at >= session.expiresAt) return { ok: false, reason: 'session_expired' };
    return { ok: true, session };
  }

  function revoke(sessionId, { actor, at = now(), reason = 'user_logout' } = {}) {
    const found = resolve(sessionId, { at });
    if (!found.ok) return found;
    if (typeof actor !== 'string' || !actor || /^ai:|^auto:|^system:auto/.test(actor)) {
      return { ok: false, reason: 'human_actor_required' };
    }
    const updated = { ...found.session, revokedAt: at, revokedBy: actor, revocationReason: reason };
    store.set(sessionId, updated);
    return { ok: true, session: updated };
  }

  return { issue, resolve, revoke, store, tenantBySubject, ttlSeconds };
}

/**
 * Build a control-plane authenticator from an OIDC verifier and a session
 * manager. Bearer tokens are ID tokens; the returned session carries the
 * server-derived tenant and opaque session id.
 */
export function createOidcAuthenticator({ verify, sessions, mapTenant } = {}) {
  if (typeof verify !== 'function' || typeof mapTenant !== 'function') {
    throw new TypeError('verify and mapTenant are required');
  }
  return (req) => {
    const headers = req && req.headers ? req.headers : {};
    // An established opaque session takes precedence: revocation and expiry
    // must be enforced on every subsequent request, not only at login.
    if (headers['x-ats-session'] !== undefined) {
      const found = sessions.resolve(headers['x-ats-session']);
      if (!found.ok) return { ok: false, reason: found.reason };
      return {
        ok: true,
        subject: found.session.subject,
        tenantId: found.session.tenantId,
        sessionId: found.session.sessionId,
      };
    }
    const header = headers.authorization;
    if (typeof header !== 'string') return { ok: false, reason: 'missing_user_token' };
    const m = /^Bearer ([^\s]+)$/.exec(header.trim());
    if (!m) return { ok: false, reason: 'malformed_authorization' };
    const verified = verify(m[1]);
    if (!verified || verified.ok !== true) return { ok: false, reason: (verified && verified.reason) || 'invalid_id_token' };
    const tenantId = mapTenant(verified.claims);
    if (typeof tenantId !== 'string' || !TENANT_RE.test(tenantId)) return { ok: false, reason: 'tenant_not_mapped' };
    const issued = sessions.issue(verified.claims, tenantId);
    if (!issued.ok) return { ok: false, reason: issued.reason };
    return {
      ok: true,
      subject: verified.claims.sub,
      tenantId,
      sessionId: issued.session.sessionId,
      claimsDigest: sha256(JSON.stringify({ sub: verified.claims.sub, iss: verified.claims.iss, aud: verified.claims.aud })),
    };
  };
}
