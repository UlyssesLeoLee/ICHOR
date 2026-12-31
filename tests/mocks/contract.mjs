/**
 * ai-test-mock-contract/v1 — contract definitions for the shared mock layer.
 *
 * A mock is only useful when its response shape cannot silently drift from the
 * real external boundary it stands in for. This module defines the minimum
 * required shape for every boundary mocked in UT/IT and validates payloads
 * before they are handed to product code. It does NOT attest real external
 * behaviour: mock payloads are never evidence for ST acceptance.
 */
export const MOCK_FRAMEWORK_CONTRACT = 'ai-test-mock-framework/v1';
export const MOCK_CONTRACT_VERSION = 1;

const NON_EMPTY_STRING = (v) => typeof v === 'string' && v.trim().length > 0;
const ARRAY = (v) => Array.isArray(v);
const OBJECT = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const FUNCTIONS = (v) => Array.isArray(v) && v.every((f) => typeof f === 'function');
const NUMBER = (v) => typeof v === 'number' && Number.isFinite(v);

export const MOCK_BOUNDARIES = Object.freeze({
  'oidc-jwks': {
    description: 'JWKS document served by an OIDC issuer fixture',
    fields: { keys: ARRAY },
    forbidWildcard: ['keys'],
  },
  'oidc-id-token': {
    description: 'OIDC ID token claims fixture',
    fields: { iss: NON_EMPTY_STRING, aud: (v) => NON_EMPTY_STRING(v) || ARRAY(v), sub: NON_EMPTY_STRING, exp: NUMBER, iat: NUMBER },
  },
  'ai-chat-completion': {
    description: 'OpenAI-compatible chat completion response fixture',
    fields: { choices: ARRAY },
  },
  's3-multipart': {
    description: 'S3-compatible multipart upload fixture',
    fields: { uploadId: NON_EMPTY_STRING, etag: NON_EMPTY_STRING },
  },
  'runner-enrollment': {
    description: 'ATS-503 node enrollment record fixture',
    fields: { nodeId: NON_EMPTY_STRING, platform: NON_EMPTY_STRING, capabilities: ARRAY, publicKeyJwk: OBJECT },
  },
  'adapter-capability': {
    description: 'ATS-301 capability negotiation result fixture',
    fields: { adapter: NON_EMPTY_STRING, contractVersion: NUMBER, requested: ARRAY, supported: (v) => typeof v === 'boolean', missing: ARRAY },
  },
  'playwright-cli-list': {
    description: 'Playwright CLI --list discovery fixture',
    fields: { suite: NON_EMPTY_STRING, tests: ARRAY },
  },
  'evidence-manifest': {
    description: 'Evidence manifest with SHA-256 entries',
    fields: { files: ARRAY, sha256: OBJECT },
  },
  'mock-clock': {
    description: 'Deterministic injectable clock',
    fields: { now: (v) => typeof v === 'function', nowSeconds: (v) => typeof v === 'function', advance: (v) => typeof v === 'function', calls: ARRAY },
  },
  'mock-store': {
    description: 'Deterministic in-memory store with rollback',
    fields: { get: (v) => typeof v === 'function', set: (v) => typeof v === 'function', delete: (v) => typeof v === 'function', snapshot: (v) => typeof v === 'function' },
  },
});

const PLACEHOLDER = /^(?:<.*>|TBD|TODO|placeholder|待填写|待定|模板)$/i;

/**
 * Validate one mock payload against a named boundary.
 * Returns `{ ok, boundary, contract, errors }`; never throws on bad payloads.
 */
export function validateMockContract(boundary, payload) {
  const errors = [];
  const spec = MOCK_BOUNDARIES[boundary];
  if (!spec) {
    return { ok: false, boundary, contract: MOCK_CONTRACT_VERSION, errors: ['unknown_boundary'] };
  }
  if (!OBJECT(payload)) {
    return { ok: false, boundary, contract: MOCK_CONTRACT_VERSION, errors: ['payload_not_object'] };
  }
  for (const [key, rule] of Object.entries(spec.fields)) {
    if (!Object.hasOwn(payload, key) || payload[key] === undefined || payload[key] === null) {
      errors.push(`missing_field:${key}`);
      continue;
    }
    if (!rule(payload[key])) errors.push(`invalid_field:${key}`);
    if (spec.forbidWildcard?.includes(key) && payload[key] === '*') errors.push(`forbidden_wildcard:${key}`);
    if (typeof payload[key] === 'string' && PLACEHOLDER.test(payload[key].trim())) {
      errors.push(`placeholder_value:${key}`);
    }
  }
  return { ok: errors.length === 0, boundary, contract: MOCK_CONTRACT_VERSION, errors };
}

/** Throw a descriptive error when a mock payload violates its boundary contract. */
export function assertMockContract(boundary, payload) {
  const result = validateMockContract(boundary, payload);
  if (!result.ok) {
    const err = new Error(`mock contract ${boundary} violated: ${result.errors.join(', ')}`);
    err.code = 'MOCK_CONTRACT_VIOLATION';
    err.boundary = boundary;
    err.errors = result.errors;
    throw err;
  }
  return result;
}

/** Minimal valid example payloads, used by the contract probe (positive control). */
export function examplePayload(boundary) {
  switch (boundary) {
    case 'oidc-jwks': return { keys: [{ kty: 'RSA', kid: 'fixture-key', n: 'AQAB', e: 'AQAB', alg: 'RS256', use: 'sig' }] };
    case 'oidc-id-token': return { iss: 'https://issuer.fixture', aud: 'ichor-fixture', sub: 'usr_fixture', exp: 1_700_000_100, iat: 1_700_000_000 };
    case 'ai-chat-completion': return { choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }] };
    case 's3-multipart': return { uploadId: 'up_fixture', etag: 'etag_fixture' };
    case 'runner-enrollment': return { nodeId: 'nod_0000000000000001', platform: 'linux', capabilities: ['playwright'], publicKeyJwk: { kty: 'OKP', crv: 'Ed25519', x: 'fixture' } };
    case 'adapter-capability': return { adapter: 'mock', contractVersion: 1, requested: ['discover'], supported: true, missing: [] };
    case 'playwright-cli-list': return { suite: 'fixture.spec.ts', tests: [{ title: 'fixture case' }] };
    case 'evidence-manifest': return { files: ['report.json'], sha256: { 'report.json': 'a'.repeat(64) } };
    case 'mock-clock': return { now: () => 0, nowSeconds: () => 0, advance: () => 0, calls: [] };
    case 'mock-store': return { get: () => undefined, set: () => undefined, delete: () => false, snapshot: () => ({}) };
    default: throw new Error(`unknown boundary: ${boundary}`);
  }
}
