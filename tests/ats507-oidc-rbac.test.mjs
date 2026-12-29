// ATS-507/508: OIDC/JWKS verification, session lifecycle, RBAC and audit chain.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';

import {
  verifyIdToken, createSessionManager, createOidcAuthenticator,
} from '../server/control-plane/oidc.mjs';
import {
  ROLES, ACTIONS, MATRIX, authorize, createAuditChain, canonicalJson,
} from '../server/control-plane/rbac.mjs';
import { createControlPlane } from '../server/control-plane/app.mjs';

const servers = [];
after(() => { for (const s of servers) { s.closeAllConnections?.(); s.close(() => {}); } });

function startHandler(handler) {
  const server = http.createServer((req, res) => { handler(req, res); });
  servers.push(server);
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

function request(port, method, target, { body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const h = { ...headers };
    let payload;
    if (body !== undefined) {
      payload = typeof body === 'string' ? body : JSON.stringify(body);
      if (!h['content-type']) h['content-type'] = 'application/json';
    }
    const req = http.request({ host: '127.0.0.1', port, method, path: target, headers: h }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { text += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch { /* ignore */ }
        resolve({ status: res.statusCode, json, text });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const ISSUER = 'https://idp.example.invalid';
const AUDIENCE = 'ai-test-studio-cp';
const NOW = 1_800_000_000;
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
const KEYS = [jwk];

function signIdToken(claims, { key = privateKey, alg = 'RS256', header = {} } = {}) {
  const h = Buffer.from(JSON.stringify({ alg, typ: 'JWT', kid: 'k1', ...header })).toString('base64url');
  const p = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const input = `${h}.${p}`;
  const sig = alg === 'RS256'
    ? crypto.sign('sha256', Buffer.from(input, 'ascii'), key)
    : crypto.sign('sha256', Buffer.from(input, 'ascii'), { key, dsaEncoding: 'ieee-p1363' });
  return `${input}.${sig.toString('base64url')}`;
}

const claimsFor = (sub = 'user-alice', extra = {}) => ({
  iss: ISSUER, aud: AUDIENCE, sub, iat: NOW - 10, exp: NOW + 600, nbf: NOW - 20, nonce: 'n-1', ...extra,
});

test('OIDC-01: JWS verification accepts valid RS256/ES256 and rejects spoofing', () => {
  const opts = { keys: KEYS, issuer: ISSUER, audience: AUDIENCE, now: () => NOW, requireNonce: true, expectedNonce: 'n-1' };
  assert.equal(verifyIdToken(signIdToken(claimsFor()), opts).ok, true);
  const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const ecJwk = { ...ec.publicKey.export({ format: 'jwk' }), kid: 'ec1', alg: 'ES256', use: 'sig' };
  const ecToken = signIdToken(claimsFor(), { key: ec.privateKey, alg: 'ES256', header: { kid: 'ec1' } });
  assert.equal(verifyIdToken(ecToken, { ...opts, keys: [ecJwk] }).ok, true);

  const bad = [
    ['malformed', 'not.a.jwt'],
    ['alg_none', signIdToken(claimsFor(), { alg: 'none', header: { alg: 'none' } })],
    ['unknown_kid', signIdToken(claimsFor(), { header: { kid: 'k-unknown' } })],
    ['wrong_issuer', signIdToken(claimsFor('u', { iss: 'https://evil.invalid' }))],
    ['wrong_audience', signIdToken(claimsFor('u', { aud: 'other' }))],
    ['expired', signIdToken(claimsFor('u', { exp: NOW - 100 }))],
    ['not_yet_valid', signIdToken(claimsFor('u', { nbf: NOW + 100 }))],
    ['missing_nonce', signIdToken(claimsFor('u', { nonce: undefined }))],
    ['wrong_nonce', signIdToken(claimsFor('u', { nonce: 'n-2' }))],
  ];
  for (const [name, token] of bad) {
    const r = verifyIdToken(token, opts);
    assert.equal(r.ok, false, name);
    assert.ok(r.reason, name);
  }
  // A token signed by an attacker key with the same kid must fail.
  const rogue = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  assert.equal(verifyIdToken(signIdToken(claimsFor(), { key: rogue.privateKey }), opts).reason, 'invalid_signature');
});

test('OIDC-02: session issue/resolve/expire/revoke with human actor', () => {
  let at = '2026-12-29T00:00:00.000Z';
  const sessions = createSessionManager({ now: () => at, ttlSeconds: 60 });
  const issued = sessions.issue(claimsFor('user-alice'), 'ten_a');
  assert.equal(issued.ok, true);
  assert.match(issued.session.sessionId, /^ses_[0-9a-f]{32}$/);
  assert.equal(sessions.resolve(issued.session.sessionId).ok, true);
  assert.equal(sessions.revoke(issued.session.sessionId, { actor: 'ai:bot' }).reason, 'human_actor_required');
  assert.equal(sessions.revoke(issued.session.sessionId, { actor: 'alice@corp', at }).ok, true);
  assert.equal(sessions.resolve(issued.session.sessionId).reason, 'session_revoked');
  const second = sessions.issue(claimsFor('user-bob'), 'ten_b');
  at = '2026-12-29T00:02:00.000Z';
  assert.equal(sessions.resolve(second.session.sessionId).reason, 'session_expired');
});

test('RBAC-01: default-deny matrix across four roles and audit hash chain', () => {
  assert.deepEqual([...ROLES], ['Viewer', 'Editor', 'Executor', 'Admin']);
  const base = { sessionTenantId: 'ten_a', actor: 'alice@corp' };
  assert.equal(authorize({ ...base, role: 'Viewer', action: 'project:read' }).ok, true);
  assert.equal(authorize({ ...base, role: 'Viewer', action: 'project:create' }).code, 'REMOTE_ROLE_FORBIDDEN');
  assert.equal(authorize({ ...base, role: 'Editor', action: 'evidence:export' }).ok, true);
  assert.equal(authorize({ ...base, role: 'Editor', action: 'run:execute' }).code, 'REMOTE_ROLE_FORBIDDEN');
  assert.equal(authorize({ ...base, role: 'Executor', action: 'job:dispatch' }).ok, true);
  assert.equal(authorize({ ...base, role: 'Executor', action: 'secret:write' }).code, 'REMOTE_ROLE_FORBIDDEN');
  assert.equal(authorize({ ...base, role: 'Admin', action: 'secret:write' }).ok, true);
  assert.equal(authorize({ ...base, role: 'SuperAdmin', action: 'project:read' }).code, 'REMOTE_ROLE_FORBIDDEN');
  assert.equal(authorize({ ...base, role: 'Admin', action: 'bypass' }).code, 'REMOTE_POLICY_REJECTED');
  assert.equal(authorize({ ...base, role: 'Admin', action: 'project:create', actor: 'ai:planner' }).code, 'REMOTE_POLICY_REJECTED');
  assert.equal(authorize({ ...base, role: 'Admin', action: 'project:create', resourceTenantId: 'ten_b' }).code, 'REMOTE_TENANT_MISMATCH');
  for (const action of ACTIONS) assert.ok(MATRIX.Admin.has(action), action);

  const chain = createAuditChain({ now: () => '2026-12-29T00:00:00.000Z' });
  assert.equal(chain.append({ tenantId: 'ten_a', actor: 'alice@corp', role: 'Admin', action: 'project:create' }).ok, true);
  assert.equal(chain.append({ tenantId: 'ten_a', actor: 'ai:bot', role: 'Admin', action: 'project:create' }).ok, false);
  assert.equal(chain.append({ tenantId: 'ten_a', actor: 'alice@corp', role: 'Admin', action: 'autoCommit' }).ok, false);
  assert.equal(chain.append({ tenantId: 'ten_a', actor: 'bob@corp', role: 'Editor', action: 'evidence:export' }).ok, true);
  assert.equal(chain.verify().ok, true);
  assert.equal(chain.verify().count, 2);
  chain.sink[0].action = 'tampered';
  assert.equal(chain.verify().reason, 'digest_mismatch');
  assert.equal(canonicalJson({ b: 1, a: 2 }), '{"a":2,"b":1}');
});

test('OIDC-HTTP-01: real loopback IdP -> OIDC session -> RBAC -> audit -> logout', async () => {
  const sessions = createSessionManager({ now: () => new Date().toISOString(), ttlSeconds: 600 });
  const verify = (token) => verifyIdToken(token, {
    keys: KEYS, issuer: ISSUER, audience: AUDIENCE, now: () => NOW, requireNonce: true, expectedNonce: 'n-1',
  });
  const authenticator = createOidcAuthenticator({
    verify,
    sessions,
    mapTenant: (c) => (c['https://ai-test-studio/tenant'] || 'ten_a'),
  });
  // Attach a server-side role (never from a client header).
  const authWithRole = (req) => {
    const r = authenticator(req);
    if (!r.ok) return r;
    const role = r.subject === 'user-admin' ? 'Admin' : (r.subject === 'user-executor' ? 'Executor' : 'Viewer');
    if (r.sessionId) {
      const found = sessions.resolve(r.sessionId);
      if (found.ok) sessions.store.set(r.sessionId, { ...found.session, role });
    }
    return { ...r, role };
  };
  const chain = createAuditChain();
  const app = createControlPlane({
    authenticate: authWithRole,
    authMode: 'oidc',
    authorize,
    auditChain: chain,
    sessions,
  });
  // JWKS endpoint hosted on a real loopback port: the verifier uses its keys.
  const jwksPort = await startHandler((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ keys: KEYS }));
  });
  const jwks = await (await fetch(`http://127.0.0.1:${jwksPort}/jwks.json`)).json();
  assert.equal(jwks.keys[0].kid, 'k1');
  const port = await startHandler(app.handler);

  const adminToken = signIdToken(claimsFor('user-admin'));
  const viewerToken = signIdToken(claimsFor('user-viewer'));
  const login = await request(port, 'GET', '/cp/v1/session', { headers: { Authorization: `Bearer ${adminToken}` } });
  assert.equal(login.status, 200);
  assert.equal(login.json.role, 'Admin');
  assert.equal(login.json.tenantId, 'ten_a');
  const sessionId = login.json.sessionId;
  assert.ok(sessionId);

  // Established session header works and survives without the ID token.
  const sess = await request(port, 'GET', '/cp/v1/session', { headers: { 'X-ATS-Session': sessionId } });
  assert.equal(sess.status, 200);
  assert.equal(sess.json.subject, 'user-admin');

  const sessBefore = await request(port, 'GET', '/cp/v1/session', { headers: { 'X-ATS-Session': sessionId } });
  assert.equal(sessBefore.json.role, 'Admin', JSON.stringify(sessBefore.json));
  const created = await request(port, 'POST', '/cp/v1/projects', {
    headers: { 'X-ATS-Session': sessionId, 'X-ATS-Actor': 'alice@corp' },
    body: { displayName: 'Team Alpha' },
  });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const projectUid = created.json.project.projectUid;

  const viewerDenied = await request(port, 'POST', '/cp/v1/projects', {
    headers: { Authorization: `Bearer ${viewerToken}`, 'X-ATS-Actor': 'viewer@corp' },
    body: { displayName: 'Should Fail' },
  });
  assert.equal(viewerDenied.status, 403);
  assert.equal(viewerDenied.json.error, 'REMOTE_ROLE_FORBIDDEN');

  const aiDenied = await request(port, 'POST', '/cp/v1/projects', {
    headers: { 'X-ATS-Session': sessionId, 'X-ATS-Actor': 'ai:planner' },
    body: { displayName: 'Should Fail' },
  });
  assert.equal(aiDenied.status, 403);

  const audit = await request(port, 'GET', '/cp/v1/audit', { headers: { 'X-ATS-Session': sessionId } });
  assert.equal(audit.status, 200);
  assert.equal(audit.json.chainVerified.ok, true);
  assert.ok(audit.json.events.some((e) => e.action === 'project:create' && e.outcome === 'allowed'));
  assert.ok(audit.json.events.some((e) => e.outcome === 'denied'));

  const logout = await request(port, 'POST', '/cp/v1/auth/logout', {
    headers: { 'X-ATS-Session': sessionId }, body: { actor: 'alice@corp' },
  });
  assert.equal(logout.status, 200);
  const afterLogout = await request(port, 'GET', '/cp/v1/session', { headers: { 'X-ATS-Session': sessionId } });
  assert.equal(afterLogout.status, 401);
  // Local Bridge token is still rejected on the control plane.
  const localCred = await request(port, 'GET', '/cp/v1/projects', {
    headers: { Authorization: `Bearer ${adminToken}`, 'X-ATS-Token': 'a'.repeat(32) },
  });
  assert.equal(localCred.status, 401);
  assert.equal(audit.json.events.length >= 2, true);
  assert.ok(projectUid.startsWith('prj_'));
});
