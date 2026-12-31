/**
 * ai-test-mock-framework/v1 — unit + negative-control suite for the shared
 * mock layer itself. Verifies contract validation, route matching, ordered
 * responses, fault injection, rollback transactions, adapter negotiation,
 * registry isolation and fixture boundaries.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';

import {
  MOCK_FRAMEWORK_CONTRACT, MOCK_CONTRACT_VERSION, MOCK_BOUNDARIES,
  validateMockContract, assertMockContract, examplePayload,
  FAULT_CATALOG, faults, applyFault, MockFaultError,
  createMockClock, createMockFetch, createMockStore, createMockAdapter,
  createMockProvider, MockRegistry, MockExpectationError, withMocks,
  FIXTURE_BOUNDARY, createProjectFixture, createEvidenceFixture, withFixture,
} from './mocks/index.mjs';
import { ADAPTER_CONTRACT_VERSION, assertAdapter, negotiate, requireCapability } from '../server/adapters/contract.mjs';

test('MF-01: framework contract and boundary catalog are fixed', () => {
  assert.equal(MOCK_FRAMEWORK_CONTRACT, 'ai-test-mock-framework/v1');
  assert.equal(MOCK_CONTRACT_VERSION, 1);
  assert.equal(Object.keys(MOCK_BOUNDARIES).length, 10);
  for (const [name, spec] of Object.entries(MOCK_BOUNDARIES)) {
    assert.ok(spec.description.length > 0, name);
    assert.ok(Object.keys(spec.fields).length >= 1, name);
  }
});

test('MF-02: every boundary has a valid positive example payload', () => {
  for (const name of Object.keys(MOCK_BOUNDARIES)) {
    assert.equal(validateMockContract(name, examplePayload(name)).ok, true, name);
    assert.doesNotThrow(() => assertMockContract(name, examplePayload(name)), name);
  }
});

test('MF-03: contract validation rejects unknown boundaries, bad types and placeholders', () => {
  assert.deepEqual(validateMockContract('nonexistent-boundary', {}).errors, ['unknown_boundary']);
  assert.deepEqual(validateMockContract('oidc-jwks', null).errors, ['payload_not_object']);
  assert.deepEqual(validateMockContract('oidc-jwks', []).errors, ['payload_not_object']);
  assert.ok(validateMockContract('oidc-jwks', {}).errors.includes('missing_field:keys'));
  assert.ok(validateMockContract('oidc-jwks', { keys: '*' }).errors.includes('forbidden_wildcard:keys'));
  assert.ok(validateMockContract('oidc-jwks', { keys: 'TBD' }).errors.includes('invalid_field:keys'));
  assert.ok(validateMockContract('oidc-id-token', { ...examplePayload('oidc-id-token'), iss: '<真实姓名>' })
    .errors.includes('placeholder_value:iss'));
  assert.throws(() => assertMockContract('runner-enrollment', {}), { code: 'MOCK_CONTRACT_VIOLATION' });
});

test('MF-04: mock clock is deterministic and records every operation', () => {
  const clock = createMockClock({ startMs: 1_700_000_000_000, stepMs: 250 });
  assert.equal(clock.now(), 1_700_000_000_000);
  assert.equal(clock.nowSeconds(), 1_700_000_000);
  assert.equal(clock.advance(), 1_700_000_000_250);
  assert.equal(clock.set(1_700_000_010_000), 1_700_000_010_000);
  assert.equal(clock.calls.length, 4);
  assert.equal(validateMockContract('mock-clock', clock).ok, true);
  clock.reset();
  assert.equal(clock.now(), 1_700_000_000_000);
  assert.equal(clock.calls.length, 1);
});

test('MF-05: mock clock rejects invalid steps', () => {
  const clock = createMockClock();
  assert.throws(() => clock.advance(-1), { code: 'MOCK_INVALID_STEP' });
  assert.throws(() => clock.advance(Number.NaN), { code: 'MOCK_INVALID_STEP' });
  assert.throws(() => clock.set('tomorrow'), { code: 'MOCK_INVALID_STEP' });
});

test('MF-06: fetch routes match exact, prefix, RegExp and predicate with call history', async () => {
  const mock = createMockFetch();
  mock.route({ url: 'https://fixture.invalid/exact', respond: { kind: 'exact' } })
    .route({ method: 'POST', url: 'https://fixture.invalid/prefix*', respond: { kind: 'prefix' } })
    .route({ url: /fake\.invalid\/item\/(\d+)/, respond: { kind: 'regex' } })
    .route({ url: (u) => u.includes('predicate'), respond: { kind: 'predicate' } });
  assert.deepEqual(await (await mock.fetch('https://fixture.invalid/exact')).json(), { kind: 'exact' });
  assert.deepEqual(await (await mock.fetch('https://fixture.invalid/prefix/a', { method: 'POST' })).json(), { kind: 'prefix' });
  assert.deepEqual(await (await mock.fetch('https://fake.invalid/item/42')).json(), { kind: 'regex' });
  assert.deepEqual(await (await mock.fetch('https://any.invalid/predicate')).json(), { kind: 'predicate' });
  mock.assertCalled(4);
  assert.deepEqual(mock.calls.map((c) => c.matched), ['route-1', 'route-2', 'route-3', 'route-4']);
  mock.assertUnconsumed();
});

test('MF-07: strict fetch rejects unmocked requests, non-strict returns 404', async () => {
  const strict = createMockFetch({ strict: true });
  await assert.rejects(() => strict.fetch('https://fixture.invalid/missing'), { code: 'MOCK_UNMATCHED_REQUEST' });
  strict.assertCalled(1);
  assert.equal(strict.calls[0].matched, null);
  const loose = createMockFetch({ strict: false });
  const res = await loose.fetch('https://fixture.invalid/missing');
  assert.equal(res.status, 404);
  assert.equal(res.ok, false);
});

test('MF-08: ordered sequences and expectations detect unconsumed responses', async () => {
  const mock = createMockFetch({
    routes: [{ name: 'seq', url: 'https://fixture.invalid/seq', respond: [{ step: 1 }, { step: 2 }] }],
  });
  assert.deepEqual(await (await mock.fetch('https://fixture.invalid/seq')).json(), { step: 1 });
  assert.throws(() => mock.assertUnconsumed(), { code: 'MOCK_UNCONSUMED_RESPONSES' });
  assert.deepEqual(await (await mock.fetch('https://fixture.invalid/seq')).json(), { step: 2 });
  mock.assertUnconsumed();
  await assert.rejects(() => mock.fetch('https://fixture.invalid/seq'), { code: 'MOCK_UNMATCHED_REQUEST' });
  mock.assertCalled({ total: 3, byName: { seq: 2 } });
});

test('MF-09: standard fault catalog drives deterministic negative paths', async () => {
  assert.equal(FAULT_CATALOG.length, 9);
  assert.ok(FAULT_CATALOG.every((code) => code.startsWith('MOCK_')));
  const mock = createMockFetch({ routes: [
    { name: 'offline', url: 'https://fixture.invalid/off', respond: faults.offline() },
    { name: 'timeout', url: 'https://fixture.invalid/to', respond: faults.timeout(2) },
    { name: '429', url: 'https://fixture.invalid/rl', respond: faults.rateLimited() },
    { name: '500', url: 'https://fixture.invalid/err', respond: faults.serverError(503, 'down') },
    { name: 'badjson', url: 'https://fixture.invalid/json', respond: faults.malformedJson() },
    { name: 'challenge', url: 'https://fixture.invalid/chal', respond: faults.challengeExpired() },
  ] });
  await assert.rejects(() => mock.fetch('https://fixture.invalid/off'), { code: 'MOCK_NETWORK_OFFLINE' });
  await assert.rejects(() => mock.fetch('https://fixture.invalid/to'), MockFaultError);
  assert.equal((await mock.fetch('https://fixture.invalid/rl')).status, 429);
  assert.equal((await mock.fetch('https://fixture.invalid/err')).status, 503);
  assert.equal((await mock.fetch('https://fixture.invalid/json')).status, 200);
  assert.throws(() => JSON.parse(faults.malformedJson().rawBody), SyntaxError);
  assert.equal((await mock.fetch('https://fixture.invalid/chal')).status, 400);
  mock.assertCalled({ total: 6, byName: { offline: 1, timeout: 1, '429': 1, '500': 1, badjson: 1, challenge: 1 } });
  assert.equal(await applyFault(faults.diskFull()).then((r) => r.status), 507);
});

test('MF-10: mock store supports snapshots and rollback transactions', () => {
  const store = createMockStore({ a: 1 });
  assert.equal(validateMockContract('mock-store', store).ok, true);
  assert.equal(store.set('b', 2).get('b'), 2);
  const snap = store.snapshot();
  assert.throws(() => store.transaction((tx) => {
    tx.set('c', 3);
    throw new Error('abort');
  }), /abort/);
  assert.deepEqual(store.snapshot(), { a: 1, b: 2 });
  store.transaction((tx) => tx.set('d', 4));
  assert.equal(store.get('d'), 4);
  store.restore(snap);
  assert.equal(store.get('d'), undefined);
  assert.equal(store.delete('b'), true);
  assert.deepEqual(store.keys(), ['a']);
});

test('MF-11: mock adapter satisfies real adapter contract and negotiation', () => {
  const adapter = createMockAdapter({
    name: 'mock-engine',
    capabilities: [],
    handlers: { discover: () => ({ cases: ['case-1'] }) },
  });
  adapter.grant('discover', 'mock discovery fixture');
  adapter.deny('nativeBrowser', 'mock fixture has no browser');
  assert.doesNotThrow(() => assertAdapter(adapter));
  assert.equal(adapter.contractVersion, ADAPTER_CONTRACT_VERSION);
  const project = { id: 'proj_mock' };
  const ok = negotiate(adapter, project, ['discover']);
  assert.equal(ok.supported, true);
  assert.equal(validateMockContract('adapter-capability', ok).ok, true);
  assert.throws(() => requireCapability(adapter, project, ['nativeBrowser']),
    { code: 'CAPABILITY_UNSUPPORTED', message: /nativeBrowser: mock fixture has no browser/ });
  assert.deepEqual(adapter.discover({ project }), { cases: ['case-1'] });
  assert.deepEqual(adapter.calls.map((c) => c.op), ['capabilities', 'capabilities', 'discover']);
});

test('MF-12: mock provider records calls and propagates injected errors', async () => {
  const ok = createMockProvider({ name: 'p1', handler: (req, n) => ({ text: `${req.prompt}:${n}` }) });
  assert.deepEqual(await ok.complete({ prompt: 'hello' }), { text: 'hello:1' });
  assert.equal(ok.calls.length, 1);
  const bad = createMockProvider({ name: 'p2', handler: new Error('provider down') });
  await assert.rejects(() => bad.complete({ prompt: 'x' }), /provider down/);
  assert.equal(bad.calls.length, 1);
});

test('MF-13: registry enforces unique names, explicit lookup and full reset', async () => {
  const reg = new MockRegistry();
  const clock = createMockClock();
  const store = createMockStore({ k: 'v' });
  reg.register('clock', clock).register('store', store);
  assert.deepEqual(reg.names(), ['clock', 'store']);
  assert.throws(() => reg.register('clock', createMockClock()), { code: 'MOCK_REGISTRY_CONFLICT' });
  assert.throws(() => reg.get('missing'), { code: 'MOCK_REGISTRY_MISSING' });
  clock.advance();
  store.set('k', 'changed');
  assert.deepEqual(reg.snapshot(), { clock: { calls: 1 }, store: { k: 'changed' } });
  reg.resetAll();
  assert.equal(clock.calls.length, 0);
  assert.equal(store.get('k'), 'v');
});

test('MF-14: withMocks resets all registered mocks on normal and exceptional exit', async () => {
  const clock = createMockClock();
  const run = async (fail) => withMocks({ clock }, async (reg) => {
    reg.get('clock').advance();
    assert.equal(reg.assertExpectations(), reg);
    if (fail) throw new Error('boom');
  });
  await run(false);
  assert.equal(clock.calls.length, 0);
  await assert.rejects(() => run(true), /boom/);
  assert.equal(clock.calls.length, 0);
});

test('MF-15: fixtures produce verifiable synthetic bundles and stay non-ST evidence', async () => {
  assert.equal(FIXTURE_BOUNDARY.isRealBrowserEvidence, false);
  assert.equal(FIXTURE_BOUNDARY.stAcceptanceEligible, false);
  let projectPath = '';
  await withFixture(() => createProjectFixture({ cases: ['mock-a', 'mock-b'] }), (fx) => {
    projectPath = fx.root;
    assert.equal(fx.files.length, 4);
    for (const rel of fx.files) assert.ok(fs.existsSync(`${fx.root}/${rel}`), rel);
    assert.equal(fx.expected.tests.length, 2);
    const ev = createEvidenceFixture({ root: fx.root, files: { 'report.json': { verdict: 'passed' } } });
    assert.equal(validateMockContract('evidence-manifest', ev.manifest).ok, true);
    const digest = crypto.createHash('sha256')
      .update(fs.readFileSync(`${fx.root}/report.json`, 'utf8'), 'utf8').digest('hex');
    assert.equal(ev.manifest.sha256['report.json'], digest);
  });
  assert.equal(fs.existsSync(projectPath), false);
});
