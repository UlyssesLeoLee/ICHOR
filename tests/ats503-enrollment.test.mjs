// ATS-503: Ed25519 enrollment, signed requests, replay and reconnect reconciliation.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  createNodeIdentity, createNodeRegistry, signRequest, signRotation, signingInput, bodyHashOf,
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
  // A rejected actor must not burn the challenge; successful enrollment consumes it once.
  assert.equal(registry.challenges.has(id.nodeId), true);
  const ch2 = registry.challenge(id.nodeId);
  const ok = registry.enroll({
    nodeId: id.nodeId, tenantId: 'ten_a', platform: 'win32', capabilities: ['playwright'],
    publicKeyJwk: id.publicKeyJwk, challengeNonce: ch2.nonce,
    signature: enrollSig(id, id.nodeId, 'ten_a', ch2.nonce), actor: 'alice@corp',
  });
  assert.equal(ok.ok, true);
  assert.equal(registry.challenges.has(id.nodeId), false, 'a successful enrollment consumes its challenge');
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

test('ATS-503-05: dual-signed credential rotation preserves tenant and retires old key', () => {
  const clock = 1_800_000_000_000;
  const registry = createNodeRegistry({ now: () => clock });
  const oldId = createNodeIdentity({ platform: 'win32' });
  const newId = createNodeIdentity({ platform: 'win32' });
  const ch = registry.challenge(oldId.nodeId);
  assert.equal(registry.enroll({
    nodeId: oldId.nodeId, tenantId: 'ten_a', platform: 'win32', capabilities: ['playwright'],
    publicKeyJwk: oldId.publicKeyJwk, challengeNonce: ch.nonce,
    signature: enrollSig(oldId, oldId.nodeId, 'ten_a', ch.nonce), actor: 'alice@corp',
  }).ok, true);

  const rch = registry.challenge(oldId.nodeId);
  const sigs = signRotation(oldId, newId, rch.nonce);
  const bad = registry.rotate({
    oldNodeId: oldId.nodeId, newNodeId: newId.nodeId, tenantId: 'ten_a',
    newPublicKeyJwk: newId.publicKeyJwk, challengeNonce: rch.nonce,
    oldSignature: sigs.oldSignature, newSignature: sigs.newSignature, actor: 'ai:bot',
  });
  assert.equal(bad.code, 'REMOTE_POLICY_REJECTED');
  assert.equal(registry.challenges.has(oldId.nodeId), true, 'rejected actor does not burn the challenge');

  const ch2 = registry.challenge(oldId.nodeId);
  const sigs2 = signRotation(oldId, newId, ch2.nonce);
  const bound = [];
  const ok = registry.rotate({
    oldNodeId: oldId.nodeId, newNodeId: newId.nodeId, tenantId: 'ten_a',
    newPublicKeyJwk: newId.publicKeyJwk, challengeNonce: ch2.nonce,
    oldSignature: sigs2.oldSignature, newSignature: sigs2.newSignature,
    actor: 'alice@corp', scheduler: { bindNode: (id, t) => bound.push([id, t]) },
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.node.tenantId, 'ten_a');
  assert.equal(ok.node.rotationCount, 1);
  assert.equal(ok.node.rotatedFrom, oldId.nodeId);
  assert.equal(registry.store.get(oldId.nodeId).status, 'rotated');
  assert.ok(registry.store.get(oldId.nodeId).revokedAt);
  assert.deepEqual(bound, [[newId.nodeId, 'ten_a']]);

  const oldReq = signRequest(oldId, { method: 'GET', path: '/api/remote/jobs', timestamp: clock, nonce: 'd'.repeat(32) });
  assert.equal(registry.verifyRequest({ headers: oldReq, method: 'GET', path: '/api/remote/jobs', nowMs: clock }).code, 'REMOTE_UNAUTHENTICATED');
  const newReq = signRequest(newId, { method: 'GET', path: '/api/remote/jobs', timestamp: clock, nonce: 'e'.repeat(32) });
  assert.equal(registry.verifyRequest({ headers: newReq, method: 'GET', path: '/api/remote/jobs', nowMs: clock }).ok, true);
});

test('ATS-503-06: rotation rejects wrong tenant, forged new-key proof, and replayed challenge', () => {
  const registry = createNodeRegistry({ now: () => 1_800_000_000_000 });
  const oldId = createNodeIdentity({ platform: 'linux' });
  const newId = createNodeIdentity({ platform: 'linux' });
  const otherId = createNodeIdentity({ platform: 'linux' });
  const ch = registry.challenge(oldId.nodeId);
  registry.enroll({
    nodeId: oldId.nodeId, tenantId: 'ten_a', platform: 'linux', capabilities: [],
    publicKeyJwk: oldId.publicKeyJwk, challengeNonce: ch.nonce,
    signature: enrollSig(oldId, oldId.nodeId, 'ten_a', ch.nonce), actor: 'alice@corp',
  });
  const rch = registry.challenge(oldId.nodeId);
  const sigs = signRotation(oldId, newId, rch.nonce);
  const base = {
    oldNodeId: oldId.nodeId, newNodeId: newId.nodeId, tenantId: 'ten_a',
    newPublicKeyJwk: newId.publicKeyJwk, ...sigs, actor: 'alice@corp',
  };
  assert.equal(registry.rotate({ ...base, tenantId: 'ten_b', challengeNonce: rch.nonce }).code, 'REMOTE_TENANT_MISMATCH');
  assert.equal(registry.rotate({
    ...base, newSignature: signRotation(oldId, otherId, rch.nonce).newSignature,
    challengeNonce: rch.nonce,
  }).code, 'REMOTE_ENROLLMENT_TOKEN_INVALID');
  assert.equal(registry.rotate({ ...base, challengeNonce: rch.nonce }).ok, true);
  assert.equal(registry.challenge(oldId.nodeId).ok, false);
});
