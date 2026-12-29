#!/usr/bin/env node
/**
 * ATS-507/508 real loopback OIDC + RBAC + hash-chain audit probe.
 * Evidence: docs/evidence/ATS-507/oidc-rbac.json, docs/evidence/ATS-508/oidc-rbac.json
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { verifyIdToken, createSessionManager, createOidcAuthenticator } from '../../server/control-plane/oidc.mjs';
import { authorize, createAuditChain, MATRIX, ROLES } from '../../server/control-plane/rbac.mjs';
import { createControlPlane } from '../../server/control-plane/app.mjs';

const ISSUER = 'https://idp.example.invalid';
const AUDIENCE = 'ai-test-studio-cp';
const NOW = 1_800_000_000;
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k-507', alg: 'RS256', use: 'sig' };
const signToken = (claims) => {
  const h = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'k-507' })).toString('base64url');
  const p = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${h}.${p}.${crypto.sign('sha256', Buffer.from(`${h}.${p}`, 'ascii'), privateKey).toString('base64url')}`;
};
const baseClaims = { iss: ISSUER, aud: AUDIENCE, sub: 'user-admin', iat: NOW - 10, exp: NOW + 600, nonce: 'n-507' };
const opts = { keys: [jwk], issuer: ISSUER, audience: AUDIENCE, now: () => NOW, requireNonce: true, expectedNonce: 'n-507' };

const checks = [];
const check = (name, pass, detail = {}) => { assert.ok(pass, name); checks.push({ name, pass: true, ...detail }); };

const sessions = createSessionManager({ now: () => new Date().toISOString(), ttlSeconds: 600 });
const chain = createAuditChain();
const auth = createOidcAuthenticator({
  verify: (t) => verifyIdToken(t, opts),
  sessions,
  mapTenant: (c) => c['https://ai-test-studio/tenant'] || 'ten_a',
});
const authWithRole = (req) => {
  const r = auth(req);
  if (!r.ok) return r;
  const role = r.subject === 'user-admin' ? 'Admin' : 'Viewer';
  if (r.sessionId) {
    const found = sessions.resolve(r.sessionId);
    if (found.ok) sessions.store.set(r.sessionId, { ...found.session, role });
  }
  return { ...r, role };
};
const app = createControlPlane({ authenticate: authWithRole, authMode: 'oidc', authorize, auditChain: chain, sessions });
const jwksServer = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ keys: [jwk] }));
});
const server = http.createServer((req, res) => app.handler(req, res));
await new Promise((r) => jwksServer.listen(0, '127.0.0.1', r));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const jwksPort = jwksServer.address().port;
const call = (method, target, { token, session, body, actor } = {}) => new Promise((resolve, reject) => {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (session) headers['X-ATS-Session'] = session;
  if (actor) headers['X-ATS-Actor'] = actor;
  const req = http.request({ host: '127.0.0.1', port, method, path: target, headers }, (res) => {
    let text = '';
    res.setEncoding('utf8');
    res.on('data', (c) => { text += c; });
    res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text) }));
  });
  req.on('error', reject);
  if (body) req.write(JSON.stringify(body));
  req.end();
});

try {
  const jwks = await (await fetch(`http://127.0.0.1:${jwksPort}/jwks.json`)).json();
  check('01 real loopback JWKS publishes the signing key', jwks.keys[0].kid === 'k-507');

  const adminToken = signToken(baseClaims);
  const viewerToken = signToken({ ...baseClaims, sub: 'user-viewer' });
  const login = await call('GET', '/cp/v1/session', { token: adminToken });
  check('02 OIDC login issues server-derived tenant + opaque session',
    login.status === 200 && login.json.role === 'Admin' && login.json.tenantId === 'ten_a' && login.json.sessionId);
  const sid = login.json.sessionId;

  const created = await call('POST', '/cp/v1/projects', { session: sid, actor: 'alice@corp', body: { displayName: 'Team A' } });
  const denied = await call('POST', '/cp/v1/projects', { token: viewerToken, actor: 'viewer@corp', body: { displayName: 'Denied' } });
  check('03 RBAC allows Admin and denies Viewer with tamper-evident audit',
    created.status === 201 && denied.status === 403 && denied.json.error === 'REMOTE_ROLE_FORBIDDEN');

  const audit = await call('GET', '/cp/v1/audit', { session: sid });
  check('04 audit hash chain verifies allowed + denied events',
    audit.status === 200 && audit.json.chainVerified.ok === true
    && audit.json.events.some((e) => e.outcome === 'allowed') && audit.json.events.some((e) => e.outcome === 'denied'),
    { events: audit.json.events.length });

  const logout = await call('POST', '/cp/v1/auth/logout', { session: sid, body: { actor: 'alice@corp' } });
  const after = await call('GET', '/cp/v1/session', { session: sid });
  check('05 human logout revokes session immediately', logout.status === 200 && after.status === 401,
    { roles: ROLES.length, rbacActions: MATRIX.Admin.size });

  const out = { contract: 'ai-oidc-session/v1', aiRbacAudit: 'ai-rbac-audit/v1', checks, pass: checks.length, fail: 0,
    scope: 'Windows 11 loopback IdP + OIDC JWS + RBAC + hash-chain audit',
    unverified: ['real external IdP', 'enterprise directory', 'external tamper-proof audit storage'] };
  for (const wbs of ['ATS-507', 'ATS-508']) {
    const dir = path.resolve(`docs/evidence/${wbs}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'oidc-rbac.json'), JSON.stringify(out, null, 2) + '\n');
  }
  console.log(`ATS-507/508 oidc-rbac: ${checks.length}/${checks.length} PASS`);
  for (const c of checks) console.log('  PASS', c.name);
} finally {
  server.closeAllConnections?.(); server.close(() => {});
  jwksServer.closeAllConnections?.(); jwksServer.close(() => {});
}
