/**
 * Composable mock factories with call history, strict expectations and
 * deterministic failure injection (ai-test-mock-framework/v1).
 *
 * All factories are pure in-memory: no network, no filesystem, no clock
 * side effects outside the injected instance. They are reusable across UT/IT
 * so negative paths no longer depend on ad-hoc per-file stub copies.
 */
import { ADAPTER_CONTRACT_VERSION, REQUIRED_OPERATIONS, capability } from '../../server/adapters/contract.mjs';
import { applyFault } from './faults.mjs';

class MockExpectationError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'MockExpectationError';
    this.code = code;
    this.details = details;
  }
}

/** Injectable clock: never reads Date.now() unless explicitly told to. */
export function createMockClock({ startMs = 1_700_000_000_000, stepMs = 1000 } = {}) {
  let current = startMs;
  const calls = [];
  return {
    calls,
    now() { calls.push({ op: 'now', value: current }); return current; },
    nowSeconds() { calls.push({ op: 'nowSeconds', value: Math.floor(current / 1000) }); return Math.floor(current / 1000); },
    advance(ms = stepMs) {
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) {
        throw new MockExpectationError('MOCK_INVALID_STEP', 'clock advance requires a non-negative finite number');
      }
      current += ms;
      calls.push({ op: 'advance', value: current });
      return current;
    },
    set(ms) {
      if (typeof ms !== 'number' || !Number.isFinite(ms)) {
        throw new MockExpectationError('MOCK_INVALID_STEP', 'clock set requires a finite number');
      }
      current = ms;
      calls.push({ op: 'set', value: current });
      return current;
    },
    reset() { current = startMs; calls.length = 0; },
  };
}

function toResponse(value, status = 200) {
  const body = value === undefined ? {} : value;
  const text = () => Promise.resolve(typeof body === 'string' ? body : JSON.stringify(body));
  const res = {
    ok: status >= 200 && status < 400,
    status,
    statusText: status >= 400 ? `HTTP ${status}` : 'OK',
    headers: { get: (name) => (String(name).toLowerCase() === 'content-type' ? 'application/json' : null) },
    json: async () => {
      if (typeof body === 'string') return JSON.parse(body);
      return body;
    },
    text,
    clone: () => toResponse(body, status),
  };
  return res;
}

function matchesUrl(pattern, url) {
  if (typeof pattern === 'function') return Boolean(pattern(url));
  if (pattern instanceof RegExp) return pattern.test(url);
  if (typeof pattern === 'string') {
    return pattern.endsWith('*') ? url.startsWith(pattern.slice(0, -1)) : url === pattern;
  }
  return false;
}

/**
 * Deterministic fetch mock with ordered routes, call history and strict mode.
 * Unmatched requests throw `MOCK_UNMATCHED_REQUEST` in strict mode so a test
 * cannot silently pass on an unexpected network call.
 */
export function createMockFetch({ routes = [], strict = true } = {}) {
  const specs = [];
  const calls = [];
  let seq = 0;

  const api = {
    calls,
    route({ method = 'GET', url, respond, times, name } = {}) {
      if (url === undefined || url === null) {
        throw new MockExpectationError('MOCK_INVALID_ROUTE', 'route requires a url matcher');
      }
      const isSequence = Array.isArray(respond);
      const max = times ?? (isSequence ? respond.length : Infinity);
      const spec = {
        name: name || `route-${++seq}`,
        method: String(method).toUpperCase(),
        url,
        respond,
        sequence: isSequence,
        max,
        used: 0,
      };
      specs.push(spec);
      return api;
    },
    async fetch(input, init = {}) {
      const url = typeof input === 'string' ? input : (input?.url ?? String(input));
      const method = String(init.method || input?.method || 'GET').toUpperCase();
      const body = init.body ?? input?.body;
      const call = { method, url, body, matched: null };
      calls.push(call);
      const spec = specs.find((s) => s.method === method && s.used < s.max && matchesUrl(s.url, url));
      if (!spec) {
        if (strict) throw new MockExpectationError('MOCK_UNMATCHED_REQUEST', `unmocked ${method} ${url}`, { method, url });
        return toResponse({ error: 'mock_unmatched' }, 404);
      }
      spec.used++;
      call.matched = spec.name;
      const item = spec.sequence ? spec.respond[spec.used - 1] : spec.respond;
      const resolved = await applyFault(typeof item === 'function'
        ? item({ input, init, method, url, body, callIndex: spec.used, call })
        : item);
      if (resolved && typeof resolved.status === 'number' && typeof resolved.json === 'function') return resolved;
      if (resolved && typeof resolved.status === 'number') {
        const status = resolved.status;
        return toResponse(resolved.body ?? { error: resolved.error ?? resolved.code ?? 'mock_fault' }, status);
      }
      return toResponse(resolved, 200);
    },
    assertCalled(expected) {
      if (typeof expected === 'number') {
        if (calls.length !== expected) {
          throw new MockExpectationError('MOCK_EXPECTATION_FAILED',
            `expected ${expected} calls, got ${calls.length}`);
        }
        return api;
      }
      if (expected && typeof expected === 'object') {
        if (expected.total !== undefined && calls.length !== expected.total) {
          throw new MockExpectationError('MOCK_EXPECTATION_FAILED',
            `expected ${expected.total} calls, got ${calls.length}`);
        }
        for (const [name, count] of Object.entries(expected.byName || {})) {
          const actual = calls.filter((c) => c.matched === name).length;
          if (actual !== count) {
            throw new MockExpectationError('MOCK_EXPECTATION_FAILED',
              `expected ${count} calls to ${name}, got ${actual}`);
          }
        }
        return api;
      }
      throw new MockExpectationError('MOCK_EXPECTATION_FAILED', 'assertCalled requires a number or expectation object');
    },
    assertUnconsumed() {
      const pending = specs.filter((s) => Number.isFinite(s.max) && s.used < s.max)
        .map((s) => `${s.name}:${s.used}/${s.max}`);
      if (pending.length) {
        throw new MockExpectationError('MOCK_UNCONSUMED_RESPONSES',
          `unconsumed mock responses: ${pending.join(', ')}`, { pending });
      }
      return api;
    },
    reset() {
      calls.length = 0;
      for (const s of specs) s.used = 0;
      return api;
    },
    routeCount() { return specs.length; },
  };
  for (const spec of routes) api.route(spec);
  const fetchFn = (input, init) => api.fetch(input, init);
  return Object.assign(fetchFn, api);
}

/** In-memory key/value store with snapshots and rollback transactions. */
export function createMockStore(initial = {}) {
  let data = new Map(Object.entries(initial));
  const calls = [];
  const clone = (obj) => JSON.parse(JSON.stringify(obj ?? {}));
  const api = {
    calls,
    get(key) { calls.push({ op: 'get', key }); return data.get(key); },
    has(key) { calls.push({ op: 'has', key }); return data.has(key); },
    set(key, value) { calls.push({ op: 'set', key }); data.set(key, value); return api; },
    delete(key) { calls.push({ op: 'delete', key }); return data.delete(key); },
    keys() { calls.push({ op: 'keys' }); return [...data.keys()]; },
    /** Expose the backing Map for product cores whose injectable store is a Map. */
    asMap() { return data; },
    snapshot() { return clone(Object.fromEntries(data)); },
    restore(snap) {
      const next = Object.entries(clone(snap));
      data.clear();
      for (const [k, v] of next) data.set(k, v);
      return api;
    },
    transaction(fn) {
      const before = api.snapshot();
      try {
        return fn(api);
      } catch (err) {
        api.restore(before);
        throw err;
      }
    },
    reset(snap = initial) { api.restore(snap); calls.length = 0; return api; },
  };
  return api;
}

/**
 * Adapter mock that satisfies `assertAdapter`/`negotiate` from
 * server/adapters/contract.mjs, so mocked capability negotiation cannot drift
 * from the real contract.
 */
export function createMockAdapter({ name = 'mock-adapter', capabilities = [], handlers = {} } = {}) {
  const calls = [];
  const byName = new Map(capabilities.map((c) => [c.name, c]));
  const invoke = (op, args) => {
    calls.push({ op, args });
    const handler = handlers[op];
    if (handler) return handler(args);
    if (op === 'capabilities') return [...byName.values()];
    return { ok: true, adapter: name, op };
  };
  return {
    kind: name,
    contractVersion: ADAPTER_CONTRACT_VERSION,
    calls,
    capabilities: (project) => invoke('capabilities', { project }),
    ...Object.fromEntries(REQUIRED_OPERATIONS.map((op) => [op, (args) => invoke(op, args)])),
    grant(capName, evidence = 'mock contract grant') {
      const entry = capability(capName, true, { evidence });
      byName.set(capName, entry);
      return entry;
    },
    deny(capName, reason = 'mock contract denial') {
      const entry = capability(capName, false, { reason });
      byName.set(capName, entry);
      return entry;
    },
  };
}

/** AI provider mock with call history and injectable errors. */
export function createMockProvider({ name = 'mock-provider', handler } = {}) {
  const calls = [];
  return {
    name,
    calls,
    async complete(request) {
      calls.push({ name, request });
      if (typeof handler === 'function') return handler(request, calls.length);
      if (handler instanceof Error) throw handler;
      return handler ?? { text: 'mock-response', usage: { promptTokens: 1, completionTokens: 1 } };
    },
  };
}

/** Named registry that guarantees explicit mock lifetimes and reset isolation. */
export class MockRegistry {
  constructor() { this.mocks = new Map(); }
  register(name, mock) {
    if (typeof name !== 'string' || !name || this.mocks.has(name)) {
      throw new MockExpectationError('MOCK_REGISTRY_CONFLICT', `invalid or duplicate mock name: ${name}`);
    }
    this.mocks.set(name, mock);
    return this;
  }
  get(name) {
    const mock = this.mocks.get(name);
    if (!mock) throw new MockExpectationError('MOCK_REGISTRY_MISSING', `unknown mock: ${name}`);
    return mock;
  }
  has(name) { return this.mocks.has(name); }
  names() { return [...this.mocks.keys()].sort(); }
  resetAll() {
    for (const mock of this.mocks.values()) {
      if (typeof mock.reset === 'function') mock.reset();
      else if (Array.isArray(mock.calls)) mock.calls.length = 0;
    }
    return this;
  }
  assertExpectations() {
    for (const [name, mock] of this.mocks) {
      if (typeof mock.assertUnconsumed === 'function') {
        try { mock.assertUnconsumed(); } catch (err) {
          err.message = `[${name}] ${err.message}`;
          throw err;
        }
      }
    }
    return this;
  }
  snapshot() {
    return Object.fromEntries([...this.mocks].map(([name, mock]) =>
      [name, typeof mock.snapshot === 'function' ? mock.snapshot() : { calls: (mock.calls || []).length }]));
  }
}

/** Create a registry, run `fn`, then reset all mocks in `finally`. */
export async function withMocks(spec, fn) {
  const registry = new MockRegistry();
  for (const [name, factory] of Object.entries(spec)) {
    registry.register(name, typeof factory === 'function' ? factory() : factory);
  }
  try {
    return await fn(registry);
  } finally {
    registry.resetAll();
  }
}

export { MockExpectationError };
