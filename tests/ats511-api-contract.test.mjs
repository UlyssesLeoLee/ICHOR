/**
 * ATS-511 / ai-api-contract/v1 -- pure core webhook signature, expiry, replay
 * and event envelope negative controls.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../server/api-contract.mjs';
import { buildOpenApi, buildEventsSchema } from '../tools/gen_openapi.mjs';

const SECRET = 'local-test-webhook-secret-not-a-real-credential';
const NOW = 1798531200000;
const make = (over = {}) => m.buildEvent({
  type: 'engine.attempt.recorded',
  actor: 'alice-qa',
  eventId: 'evt-1',
  timestamp: '2026-12-29T00:00:00.000Z',
  data: { runId: 'r1', status: 'passed' },
  ...over,
});

test('UT-511-01: contract vocabulary and generated OpenAPI/JSON Schema agree', () => {
  const c = m.describeApiContract();
  assert.equal(c.contract, 'ai-api-contract/v1');
  assert.equal(c.signatureAlgorithm, 'HMAC-SHA256');
  assert.equal(c.deliveryVerified, false);
  const spec = buildOpenApi();
  assert.equal(spec.openapi, '3.1.0');
  assert.ok(spec.paths['/api/tms/state'] && spec.paths['/api/engines/query']);
  for (const ep of ['/api/diff-review/contract', '/api/approval-loop/contract', '/api/quality-gate/contract',
    '/api/assertion-guard/contract', '/api/isolation/contract']) {
    assert.ok(spec.paths[ep], ep);
  }
  const schema = buildEventsSchema();
  assert.deepEqual(schema.properties.type.enum, [...m.EVENT_TYPES]);
  assert.equal(schema.properties.contract.const, m.AI_API_CONTRACT_VERSION);
});

test('UT-511-02: valid signed event verifies once and consumes the nonce', () => {
  const event = make();
  assert.equal(m.validateEventEnvelope(event).digest, event.digest);
  const seen = new Set();
  const sig = m.signWebhook(event, { secret: SECRET, timestamp: NOW, nonce: 'nonce-abc-1' });
  const ok = m.verifyWebhook({ ...sig, event }, { secret: SECRET, now: NOW, seenNonces: seen });
  assert.equal(ok.ok, true);
  assert.equal(ok.event.eventId, 'evt-1');
  assert.throws(() => m.verifyWebhook({ ...sig, event }, { secret: SECRET, now: NOW, seenNonces: seen }),
    e => e.code === 'API_WEBHOOK_REPLAY');
});

test('UT-511-03: tampered payload, wrong secret and malformed signature are refused', () => {
  const event = make();
  const sig = m.signWebhook(event, { secret: SECRET, timestamp: NOW, nonce: 'nonce-abc-2' });
  // Tampering without recomputing the event digest is refused at envelope validation.
  assert.throws(() => m.verifyWebhook({ ...sig, event: { ...event, data: { runId: 'r2', status: 'passed' } } },
    { secret: SECRET, now: NOW, seenNonces: new Set() }), e => e.code === 'API_CONTRACT_INVALID');
  // Even with a valid freshly-digested envelope, replaying the old signature fails HMAC.
  const tampered = make({ data: { runId: 'r2', status: 'passed' } });
  assert.throws(() => m.verifyWebhook({ ...sig, event: tampered },
    { secret: SECRET, now: NOW, seenNonces: new Set() }), e => e.code === 'API_WEBHOOK_BAD_SIGNATURE');
  assert.throws(() => m.verifyWebhook({ ...sig, event },
    { secret: 'wrong-secret', now: NOW, seenNonces: new Set() }), e => e.code === 'API_WEBHOOK_BAD_SIGNATURE');
  assert.throws(() => m.verifyWebhook({ ...sig, signature: 'md5=abcdef', event },
    { secret: SECRET, now: NOW, seenNonces: new Set() }), e => e.code === 'API_WEBHOOK_BAD_SIGNATURE');
});

test('UT-511-04: stale or future timestamps are refused', () => {
  const event = make();
  const sig = m.signWebhook(event, { secret: SECRET, timestamp: NOW - m.WEBHOOK_TOLERANCE_MS - 1, nonce: 'n-old' });
  assert.throws(() => m.verifyWebhook({ ...sig, event }, { secret: SECRET, now: NOW, seenNonces: new Set() }),
    e => e.code === 'API_WEBHOOK_STALE');
  const future = m.signWebhook(event, { secret: SECRET, timestamp: NOW + m.WEBHOOK_TOLERANCE_MS + 1, nonce: 'n-new' });
  assert.throws(() => m.verifyWebhook({ ...future, event }, { secret: SECRET, now: NOW, seenNonces: new Set() }),
    e => e.code === 'API_WEBHOOK_STALE');
});

test('UT-511-05: AI identities, forbidden auto actions and unknown event types are refused', () => {
  for (const actor of ['agent-auto', 'bot-1', 'ai-planner', 'auto']) {
    assert.throws(() => make({ actor }), e => e.code === 'API_HUMAN_ONLY_REQUIRED', actor);
  }
  for (const key of m.describeApiContract().forbiddenAutoActions) {
    assert.throws(() => make({ data: { [key]: true } }), e => e.code === 'API_HUMAN_ONLY_REQUIRED', key);
  }
  assert.throws(() => make({ type: 'release.approved' }), e => e.code === 'API_CONTRACT_INVALID');
  assert.throws(() => m.validateEventEnvelope({ ...make(), digest: '0'.repeat(64) }),
    e => e.code === 'API_CONTRACT_INVALID');
});
