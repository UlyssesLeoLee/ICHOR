// ATS-503: Ed25519 enrollment, signed requests, replay and reconnect reconciliation.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  createNodeIdentity, createNodeRegistry, signRequest, signingInput, bodyHashOf,
} from '../server/remote-runner/enrollment.mjs';

const enrollSig = (identity, nodeId, tenantId, nonce) => crypto.sign(
  null, Buffer.from(`enroll\n${nodeId}\n${tenantId}\n${nonce}`, 'utf8'), identity.privateKey,
).toString('base64url');

test('ATS-503-01: challenge enrollment binds Ed25519 key, tenant and human actor', () => {
  const registry = createNodeRegistry({ now: () => 1_800_000_000_000 });
  const id = createNodeIdentity({ platform: 'win32' });
  const ch = registry.challenge(id.nodeId);
  assert.equal(ch.ok, true);
  const badActor = registry.enroll({
    nodeId: id.nodeId, tenantId: 'ten_a', platform: 'win32', capabilities: ['playwright'],
    publicKeyJwk: id.publicKeyJwk, challengeNonce: ch.nonce,
    signature: enrollSig(id, id.nodeId, 'ten_a', ch.nonce), actor: 'ai:bot',
  });
  assert.equal(badActor.code, 'REMOTE_POLICY_REJECTED');
  // A challenge is single-use.
  assert.equal(registry.challenges.has(id.nodeId), false);
  const ch2 = registry.challenge(id.nodeId);
  const ok = registry.enroll({
    nodeId: id.nodeId, tenantId: 'ten_a', platform: 'win32', capabilities: ['playwright'],
    publicKeyJwk: id.publicKeyJwk, challengeNonce: ch2.nonce,
    signature: enrollSig(id, id.nodeId, 'ten_a', ch2.nonce), actor: 'alice@corp',
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.node.tenantId, 'ten_a');
  const ch3 = registry.challenge(id.nodeId);
  const rebind = registry.enroll({
    nodeId: id.nodeId, tenantId: 'ten_b', platform: 'win32', capabilities: [],
    publicKeyJwk: id.publicKeyJwk, challengeNonce: ch3.nonce,
    signature: enrollSig(id, id.nodeId, 'ten_b', ch3.nonce), actor: 'alice@corp',
  });
  assert.equal(rebind.code, 'REMOTE_TENANT_MISMATCH');
});

test('ATS-503-02: signed requests reject replay, tampering and timestamp skew', () => {
  let clock = 1_800_000_000_000;
  const registry = createNodeRegistry({ now: () => clock });
  const id = createNodeIdentity({ platform: 'linux' });
  const ch = registry.challenge(id.nodeId);
  assert.equal(registry.enroll({
    nodeId: id.nodeId, tenantId: 'ten_a', platform: 'linux', capabilities: ['playwright'],
    publicKeyJwk: id.publicKeyJwk, challengeNonce: ch.nonce,
    signature: enrollSig(id, id.nodeId, 'ten_a', ch.nonce), actor: 'alice@corp',
  }).ok, true);

  const body = { jobId: 'job_1' };
  const headers = signRequest(id, { method: 'POST', path: '/api/remote/jobs', body, timestamp: clock, nonce: 'a'.repeat(32) });
  assert.equal(registry.verifyRequest({ headers, method: 'POST', path: '/api/remote/jobs', body }).ok, true);
  assert.equal(registry.verifyRequest({ headers, method: 'POST', path: '/api/remote/jobs', body }).code, 'REMOTE_UNAUTHENTICATED');
  const altered = signRequest(id, { method: 'POST', path: '/api/remote/jobs', body, timestamp: clock, nonce: 'b'.repeat(32) });
  assert.equal(registry.verifyRequest({ headers: altered, method: 'POST', path: '/api/remote/jobs', body: { jobId: 'job_2' } }).code, 'REMOTE_UNAUTHENTICATED');
  clock += 600_000;
  const stale = signRequest(id, { method: 'POST', path: '/api/remote/jobs', body, timestamp: clock - 600_000, nonce: 'c'.repeat(32) });
  assert.equal(registry.verifyRequest({ headers: stale, method: 'POST', path: '/api/remote/jobs', body, nowMs: clock }).code, 'REMOTE_UNAUTHENTICATED');
});

test('ATS-503-03: heartbeat timeout reconciliation requeues jobs and revocation needs human actor', () => {
  let clock = 1_800_000_000_000;
  const registry = createNodeRegistry({ now: () => clock, heartbeatTimeoutMs: 1000 });
  const id = createNodeIdentity({ platform: 'darwin' });
  const ch = registry.challenge(id.nodeId);
  registry.enroll({
    nodeId: id.nodeId, tenantId: 'ten_a', platform: 'darwin', capabilities: ['wdio'],
    publicKeyJwk: id.publicKeyJwk, challengeNonce: ch.nonce,
    signature: enrollSig(id, id.nodeId, 'ten_a', ch.nonce), actor: 'alice@corp',
  });
  const released = [];
  const bound = [];
  const scheduler = {
    releaseNode: (nodeId, opts) => { released.push({ nodeId, opts }); return [{ jobId: 'job_x' }]; },
    bindNode: (nodeId, tenantId) => bound.push({ nodeId, tenantId }),
  };
  assert.equal(registry.reconcile({ scheduler, at: clock }).offline.length, 0);
  clock += 2000;
  const r = registry.reconcile({ scheduler, at: clock });
  assert.deepEqual(r.offline, [id.nodeId]);
  assert.deepEqual(r.requeued, ['job_x']);
  assert.equal(released.length, 1);
  assert.equal(bound[0].tenantId, 'ten_a');
  assert.equal(registry.revoke(id.nodeId, { actor: 'ai:auto' }).code, 'REMOTE_POLICY_REJECTED');
  assert.equal(registry.revoke(id.nodeId, { actor: 'alice@corp' }).ok, true);
});

test('ATS-503-04: canonical signing input and body hash are deterministic', () => {
  const a = signingInput({ nodeId: 'nod_1', method: 'post', path: '/p', timestamp: 1, nonce: 'n', bodyHash: 'h' });
  const b = signingInput({ nodeId: 'nod_1', method: 'POST', path: '/p', timestamp: 1, nonce: 'n', bodyHash: 'h' });
  assert.equal(a, b);
  assert.equal(bodyHashOf({ b: 2, a: 1 }), bodyHashOf({ a: 1, b: 2 }));
  assert.equal(bodyHashOf(undefined), bodyHashOf({}));
});
