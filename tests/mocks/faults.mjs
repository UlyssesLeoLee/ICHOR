/**
 * Standard fault catalog for deterministic negative-path testing.
 *
 * Every fault is declarative or a callable that rejects; `applyFault`
 * normalises either form so routes, providers and adapters can share one
 * vocabulary. Faults are for UT/IT negative controls only and must never be
 * recorded as real external-environment failures or ST evidence.
 */
export const FAULT_CATALOG = Object.freeze([
  'MOCK_NETWORK_OFFLINE',
  'MOCK_TIMEOUT',
  'MOCK_RATE_LIMITED',
  'MOCK_UNAUTHORIZED',
  'MOCK_FORBIDDEN',
  'MOCK_SERVER_ERROR',
  'MOCK_MALFORMED_JSON',
  'MOCK_CHALLENGE_EXPIRED',
  'MOCK_DISK_FULL',
]);

class MockFaultError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'MockFaultError';
    this.code = code;
    this.details = details;
  }
}

export const faults = Object.freeze({
  offline: (detail = 'network offline') => ({
    ok: false, code: 'MOCK_NETWORK_OFFLINE', status: 0, error: detail, throwNetwork: true,
  }),
  timeout: (ms = 5) => async () => {
    await new Promise((_, reject) => setTimeout(
      () => reject(new MockFaultError('MOCK_TIMEOUT', `mock request timed out after ${ms}ms`, { ms })),
      ms,
    ));
  },
  rateLimited: (retryAfter = '1') => ({
    ok: false, code: 'MOCK_RATE_LIMITED', status: 429, headers: { 'retry-after': String(retryAfter) }, error: 'rate limited',
  }),
  unauthorized: (detail = 'invalid credentials') => ({
    ok: false, code: 'MOCK_UNAUTHORIZED', status: 401, error: detail,
  }),
  forbidden: (detail = 'forbidden') => ({
    ok: false, code: 'MOCK_FORBIDDEN', status: 403, error: detail,
  }),
  serverError: (status = 500, detail = 'upstream failure') => ({
    ok: false, code: 'MOCK_SERVER_ERROR', status, error: detail,
  }),
  malformedJson: () => ({
    ok: false, code: 'MOCK_MALFORMED_JSON', status: 200, rawBody: '{not-json', error: 'malformed json body',
  }),
  challengeExpired: () => ({
    ok: false, code: 'MOCK_CHALLENGE_EXPIRED', status: 400, error: 'challenge nonce expired',
  }),
  diskFull: () => ({
    ok: false, code: 'MOCK_DISK_FULL', status: 507, error: 'insufficient storage',
  }),
});

/** Resolve a declarative fault or invoke a callable fault. */
export async function applyFault(fault) {
  const value = typeof fault === 'function' ? await fault() : fault;
  if (value?.throwNetwork) {
    throw new MockFaultError(value.code || 'MOCK_NETWORK_OFFLINE', value.error || 'network fault');
  }
  if (value instanceof Error) throw value;
  return value;
}

export { MockFaultError };
