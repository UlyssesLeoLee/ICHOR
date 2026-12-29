/**
 * ATS-511 / ai-api-contract/v1 -- PURE core (only node:crypto).
 *
 * Deterministic event envelope + webhook HMAC-SHA256 verification with expiry
 * and injected replay protection. No fs, no HTTP, no network, no hardcoded
 * secrets or ports. Delivery to remote tenants is explicitly out of scope.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { FORBIDDEN_AUTO_ACTIONS } from './engines/contract.mjs';

export const AI_API_CONTRACT_VERSION = 'ai-api-contract/v1';
export const WEBHOOK_SIGNATURE_ALGORITHM = 'HMAC-SHA256';
export const WEBHOOK_TOLERANCE_MS = 300000;
export const EVENT_TYPES = Object.freeze([
  'tms.run.imported',
  'tms.defect.recorded',
  'tms.readiness.changed',
  'engine.run.created',
  'engine.attempt.recorded',
  'engine.evidence.added',
  'approval.loop.completed',
  'quality.gate.evaluated',
]);

export function canonicalJson(value) {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(v => canonicalJson(v) ?? 'null').join(',') + ']';
  return '{' + Object.keys(value).filter(k => value[k] !== undefined).sort()
    .map(k => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}
export function digestOf(value) {
  return createHash('sha256').update(canonicalJson(value) ?? 'null', 'utf8').digest('hex');
}
function fail(code, message) {
  const e = new Error(message);
  e.code = code;
  throw e;
}
function obj(v, name) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail('API_CONTRACT_INVALID', `${name} must be an object`);
  return v;
}
function str(v, name, { max = 1000 } = {}) {
  if (typeof v !== 'string' || !v || v.length > max) fail('API_CONTRACT_INVALID', `${name} must be a non-empty string <= ${max}`);
  return v;
}
export function requireHuman(actor) {
  const a = str(actor, 'actor', { max: 160 });
  if (/^(agent|bot|ai|auto)[-_]/i.test(a) || a.toLowerCase() === 'auto') {
    fail('API_HUMAN_ONLY_REQUIRED', 'a named human actor is required');
  }
  return a;
}

function signingPayload(timestamp, nonce, envelope) {
  return `${timestamp}.${nonce}.${canonicalJson(envelope)}`;
}
export function signWebhook(envelope, { secret, timestamp, nonce }) {
  const key = str(secret, 'secret', { max: 400 });
  const ts = String(timestamp ?? Date.now());
  const n = str(nonce, 'nonce', { max: 128 });
  const body = obj(envelope, 'envelope');
  const signature = 'sha256=' + createHmac('sha256', key)
    .update(signingPayload(ts, n, body), 'utf8').digest('hex');
  return { timestamp: ts, nonce: n, signature };
}

export function buildEvent({ type, actor, eventId, data = {}, timestamp = new Date().toISOString() }) {
  const body = {
    contract: AI_API_CONTRACT_VERSION,
    eventId: str(eventId, 'eventId', { max: 200 }),
    type: str(type, 'type', { max: 120 }),
    actor: requireHuman(actor),
    timestamp: str(timestamp, 'timestamp', { max: 60 }),
    data: obj(data, 'data'),
  };
  if (!EVENT_TYPES.includes(body.type)) fail('API_CONTRACT_INVALID', `unknown event type ${body.type}`);
  for (const key of FORBIDDEN_AUTO_ACTIONS) {
    if (body.data[key] === true || body.data[key] === 'auto' || body.data[key] === 'forced') {
      fail('API_HUMAN_ONLY_REQUIRED', `${key} is forbidden in event data`);
    }
  }
  return { ...body, digest: digestOf(body) };
}

export function validateEventEnvelope(input) {
  const o = obj(input, 'event');
  const body = {
    contract: str(o.contract, 'contract', { max: 120 }),
    eventId: str(o.eventId, 'eventId', { max: 200 }),
    type: str(o.type, 'type', { max: 120 }),
    actor: requireHuman(o.actor),
    timestamp: str(o.timestamp, 'timestamp', { max: 60 }),
    data: obj(o.data, 'data'),
  };
  if (body.contract !== AI_API_CONTRACT_VERSION) fail('API_CONTRACT_INVALID', 'unsupported contract');
  if (!EVENT_TYPES.includes(body.type)) fail('API_CONTRACT_INVALID', `unknown event type ${body.type}`);
  for (const key of FORBIDDEN_AUTO_ACTIONS) {
    if (body.data[key] === true || body.data[key] === 'auto' || body.data[key] === 'forced') {
      fail('API_HUMAN_ONLY_REQUIRED', `${key} is forbidden in event data`);
    }
  }
  const expected = digestOf(body);
  if (o.digest !== undefined && o.digest !== expected) fail('API_CONTRACT_INVALID', 'event digest mismatch');
  return { ...body, digest: expected };
}

export function verifyWebhook(input, { secret, now = Date.now(), seenNonces = new Set() } = {}) {
  const req = obj(input, 'webhook');
  const signature = str(req.signature, 'signature', { max: 200 });
  if (!/^sha256=[0-9a-f]{64}$/.test(signature)) fail('API_WEBHOOK_BAD_SIGNATURE', 'malformed signature');
  const ts = Number(req.timestamp);
  if (!Number.isInteger(ts) || Math.abs(now - ts) > WEBHOOK_TOLERANCE_MS) {
    fail('API_WEBHOOK_STALE', 'webhook timestamp outside tolerance window');
  }
  const nonce = str(req.nonce, 'nonce', { max: 128 });
  if (seenNonces.has(nonce)) fail('API_WEBHOOK_REPLAY', 'webhook nonce already consumed');
  const event = validateEventEnvelope(req.event);
  const key = str(secret, 'secret', { max: 400 });
  const expected = Buffer.from('sha256=' + createHmac('sha256', key)
    .update(signingPayload(req.timestamp, nonce, req.event), 'utf8').digest('hex'), 'utf8');
  const actual = Buffer.from(signature, 'utf8');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    fail('API_WEBHOOK_BAD_SIGNATURE', 'HMAC-SHA256 mismatch');
  }
  seenNonces.add(nonce);
  return { ok: true, event, digest: event.digest };
}

export function describeApiContract() {
  return Object.freeze({
    contract: AI_API_CONTRACT_VERSION,
    openApi: '3.1.0',
    eventSchema: 'https://json-schema.org/draft/2020-12/schema',
    signatureAlgorithm: WEBHOOK_SIGNATURE_ALGORITHM,
    toleranceMs: WEBHOOK_TOLERANCE_MS,
    replayProtection: 'injected nonce set (no global mutable state in core)',
    eventTypes: EVENT_TYPES,
    forbiddenAutoActions: FORBIDDEN_AUTO_ACTIONS,
    deliveryVerified: false,
  });
}
