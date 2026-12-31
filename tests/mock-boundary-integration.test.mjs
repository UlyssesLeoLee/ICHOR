/**
 * Integration of the shared mock framework with real product cores.
 *
 * These tests prove that unified mocks can drive real business logic by
 * injecting clocks, stores, JWKS fetch responses and adapter capabilities —
 * without modifying product code and without claiming ST/external evidence.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';

import {
  assertMockContract, faults, createMockClock, createMockFetch, createMockStore,
  createMockAdapter, FIXTURE_BOUNDARY, createEvidenceFixture, withFixture,
} from './mocks/index.mjs';
import { createNodeIdentity, createNodeRegistry, sign, signRequest } from '../server/remote-runner/enrollment.mjs';
import { verifyIdToken } from '../server/control-plane/oidc.mjs';
import { assertAdapter, negotiate, requireCapability } from '../server/adapters/contract.mjs';

const ISSUER = 'https://idp.mock.invalid';
const AUDIENCE = 'ai-test-studio-cp';
const NOW = 1_800_000_000;
const JWKS_URL = 'https://idp.mock.invalid/.well-known/jwks.json';

function signIdToken(claims, privateKey) {
  const h = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'mock-k1' })).toString('base64url');
  const p = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const sig = crypto.sign('sha256', Buffer.from(`${h}.${p}`, 'ascii'), privateKey);
  return `${h}.${p}.${sig.toString('base64url')}`;
}

async function loadJwksKeys(fetchImpl, url = JWKS_URL) {
  const res = await fetchImpl(url);
  if (!res.ok) {
    const err = new Error(`JWKS fetch failed: ${res.status}`);
    err.code = res.status === 429 ? 'MOCK_RATE_LIMITED' : 'MOCK_HTTP_ERROR';
    throw err;
  }
  const doc = await res.json();
  assertMockContract('oidc-jwks', doc);
  return doc.keys;
}

test('MBI-01: mock clock + store drive real Ed25519 node enrollment, replay guard and offline reconciliation', () => {
  const clock = createMockClock({ startMs: 1_700_000_000_000 });
  const store = createMockStore();
  const challenges = createMockStore();
  const seenNonces = createMockStore();
  assertMockContract('mock-clock', clock);
  assertMockContract('mock-store', store);
  const registry = createNodeRegistry({
    now: clock.now,
    store: store.asMap(),
    challenges: challenges.asMap(),
    seenNonces: seenNonces.asMap(),
    heartbeatTimeoutMs: 1000,
  });
  const identity = createNodeIdentity({ platform: 'linux', capabilities: ['playwright'] });
  const ch = registry.challenge(identity.nodeId);
  assert.equal(ch.ok, true);
  const enrolled = registry.enroll({
    nodeId: identity.nodeId,
    tenantId: 'ten_mock',
    platform: identity.platform,
    capabilities: identity.capabilities,
    publicKeyJwk: identity.publicKeyJwk,
    challengeNonce: ch.nonce,
    signature: sign(identity.privateKey, `enroll\n${identity.nodeId}\nten_mock\n${ch.nonce}`),
    actor: 'qa:owner',
  });
  assert.equal(enrolled.ok, true);
  assertMockContract('runner-enrollment', enrolled.node);
  const headers = signRequest(identity, {
    method: 'GET', path: '/api/jobs', timestamp: clock.now(), body: { scope: 'mock' },
  });
  assert.equal(registry.verifyRequest({ headers, method: 'GET', path: '/api/jobs', body: { scope: 'mock' } }).ok, true);
  assert.equal(registry.verifyRequest({ headers, method: 'GET', path: '/api/jobs', body: { scope: 'mock' } }).code,
    'REMOTE_UNAUTHENTICATED');
  assert.ok(clock.calls.length >= 8);
  clock.advance(1001);
  const rec = registry.reconcile();
  assert.deepEqual(rec.offline, [identity.nodeId]);
  assert.equal(store.get(identity.nodeId).status, 'offline');
});

test('MBI-02: mock JWKS fetch + contract guard drive real OIDC signature verification', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'mock-k1', alg: 'RS256', use: 'sig' };
  const jwks = { keys: [jwk] };
  const fetchImpl = createMockFetch({ routes: [{ name: 'jwks', url: JWKS_URL, respond: jwks }] });
  const keys = await loadJwksKeys(fetchImpl);
  const opts = { keys, issuer: ISSUER, audience: AUDIENCE, now: () => NOW, requireNonce: true, expectedNonce: 'nonce-mock' };
  const claims = { iss: ISSUER, aud: AUDIENCE, sub: 'usr-mock', iat: NOW - 10, exp: NOW + 600, nbf: NOW - 20, nonce: 'nonce-mock' };
  const token = signIdToken(claims, privateKey);
  assert.equal(verifyIdToken(token, opts).ok, true);
  const tampered = `${token.slice(0, -2)}AA`;
  assert.equal(verifyIdToken(tampered, opts).reason, 'invalid_signature');
  assert.equal(verifyIdToken(signIdToken({ ...claims, exp: NOW - 100 }, privateKey), opts).reason, 'token_expired');
  fetchImpl.assertCalled(1).assertUnconsumed();

  const badFetch = createMockFetch({ routes: [{ url: JWKS_URL, respond: { keys: '*' } }] });
  await assert.rejects(() => loadJwksKeys(badFetch), { code: 'MOCK_CONTRACT_VIOLATION' });
});

test('MBI-03: standard faults propagate through a real verification pipeline', async () => {
  const offline = createMockFetch({ routes: [{ url: JWKS_URL, respond: faults.offline() }] });
  await assert.rejects(() => loadJwksKeys(offline), { code: 'MOCK_NETWORK_OFFLINE' });
  const limited = createMockFetch({ routes: [{ url: JWKS_URL, respond: faults.rateLimited() }] });
  await assert.rejects(() => loadJwksKeys(limited), { code: 'MOCK_RATE_LIMITED' });
  assert.equal(offline.calls.length, 1);
  assert.equal(limited.calls.length, 1);
});

test('MBI-04: mock adapter passes real assertAdapter/negotiate and contract validation', () => {
  const adapter = createMockAdapter({ name: 'mock-engine' });
  adapter.grant('discover', 'mock contract discovery');
  adapter.deny('nativeBrowser', 'synthetic fixture cannot launch a real browser');
  assert.doesNotThrow(() => assertAdapter(adapter));
  const project = { id: 'proj_mock' };
  const result = negotiate(adapter, project, ['discover', 'nativeBrowser']);
  assert.equal(result.supported, false);
  assert.equal(validateCapabilityResult(result), true);
  assert.throws(() => requireCapability(adapter, project, ['nativeBrowser']),
    { message: /synthetic fixture cannot launch a real browser/ });
});

function validateCapabilityResult(result) {
  try { assertMockContract('adapter-capability', result); return true; } catch { return false; }
}

test('MBI-05: synthetic evidence fixture satisfies manifest contract and real SHA-256 recomputation', async () => {
  assert.equal(FIXTURE_BOUNDARY.stAcceptanceEligible, false);
  await withFixture(() => createEvidenceFixture({ files: {
    'report.json': { verdict: 'passed' },
    'notes.txt': 'synthetic fixture\n',
  } }), (fx) => {
    assertMockContract('evidence-manifest', fx.manifest);
    assert.equal(fx.manifest.files.length, 2);
    for (const name of fx.manifest.files) {
      const actual = crypto.createHash('sha256')
        .update(fs.readFileSync(`${fx.root}/${name}`, 'utf8'), 'utf8').digest('hex');
      assert.equal(fx.manifest.sha256[name], actual, name);
    }
  });
});
