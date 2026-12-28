/**
 * ATS-415 UT：ai-isolation-policy/v1 契约、信任分级、隔离决策、注入执行与 HTTP handler。
 * 纯内存确定性断言；不触碰宿主命令、Docker 或 wsl.exe。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../server/ai/isolation/index.mjs';

const {
  ISOLATION_POLICY_CONTRACT_VERSION, ISOLATION_POLICY_ERROR_CODES,
  describeIsolationPolicyContract, canonicalJson, sha256Hex,
  containsAbsolutePath, redactText, redactJson, sanitizeEvidenceRefs,
  classifyProjectTrust, planIsolation, planDigest, executeWithIsolation,
  bypass, forceLocal, runUntrustedLocally, createIsolationPolicyHandler,
  TRUSTED_SOURCES, TRUSTED_GIT_REMOTES,
} = api;

const CANARY = 'C:\\ats415-ut-canary\\never-echo-this\\workspace';
const REMOTE = 'https://github.com/UlyssesLeoLee/ICHOR.git';
const TRUSTED_INPUT = {
  path: 'D:\\ichor\\trusted-project',
  declaredTrust: 'trusted',
  source: 'local-trusted',
  dirty: false,
  gitRemote: REMOTE,
};
const HOST_CAPS = {
  local: { available: true, allowed: true },
  isolation: { kind: 'docker', available: false, verified: false, imagePolicy: null },
};
const VERIFIED_DOCKER = {
  local: { available: true, allowed: true },
  isolation: {
    kind: 'docker', available: true, verified: true,
    imagePolicy: { nonPrivileged: true, readOnly: true },
  },
};
const VERIFIED_VM = {
  ...VERIFIED_DOCKER,
  isolation: { ...VERIFIED_DOCKER.isolation, kind: 'vm' },
};
const okOutcome = (tag = 'ut') => {
  const digest = sha256Hex(`outcome:${tag}`);
  return {
    ok: true, digest,
    evidenceRefs: [
      { kind: 'digest', label: 'outcome.sha256', value: digest.slice(0, 24), source: `runner:${tag}` },
    ],
  };
};
const codeOf = (fn) => {
  try { fn(); return null; } catch (e) { return e?.code ?? null; }
};

function mockCall(handler, method, url, body, rawBody) {
  const listeners = new Map();
  const req = {
    method, url,
    on(event, fn) { listeners.set(event, fn); return req; },
    resume() { return req; },
  };
  const res = {
    status: 0, payload: null,
    writeHead(status) { res.status = status; },
    end(text) { res.payload = text; },
  };
  const promise = handler(req, res);
  queueMicrotask(() => {
    const data = rawBody !== undefined ? rawBody : JSON.stringify(body);
    if (data !== undefined) listeners.get('data')?.(Buffer.from(data, 'utf8'));
    listeners.get('end')?.();
  });
  return promise.then((handled) => ({
    handled, status: res.status, payload: res.payload, json: res.payload ? JSON.parse(res.payload) : null,
  }));
}

test('UT-01 contract constants, frozen descriptor and barrel exports', () => {
  assert.equal(ISOLATION_POLICY_CONTRACT_VERSION, 'ai-isolation-policy/v1');
  assert.ok(Array.isArray(ISOLATION_POLICY_ERROR_CODES) && Object.isFrozen(ISOLATION_POLICY_ERROR_CODES));
  for (const code of [
    'ISOLATION_REQUIRED_UNAVAILABLE', 'ISOLATION_POLICY_RUNNER_UNAVAILABLE',
    'ISOLATION_POLICY_EVIDENCE_INVALID', 'ISOLATION_POLICY_BYPASS_FORBIDDEN',
    'ISOLATION_POLICY_BODY_TOO_LARGE', 'ISOLATION_POLICY_INTERNAL_ERROR',
  ]) assert.ok(ISOLATION_POLICY_ERROR_CODES.includes(code), `missing error code ${code}`);

  const d = describeIsolationPolicyContract();
  assert.ok(Object.isFrozen(d));
  assert.equal(d.contract, ISOLATION_POLICY_CONTRACT_VERSION);
  assert.equal(d.bodyLimitBytes, 1024 * 1024);
  assert.equal(d.bypassForbidden, true);
  assert.deepEqual([...d.trustedSources], [...TRUSTED_SOURCES]);
  assert.deepEqual([...d.trustedGitRemotes], [...TRUSTED_GIT_REMOTES]);
  assert.deepEqual(d.isolationRequirements.imagePolicy, { nonPrivileged: true, readOnly: true });
  assert.equal(containsAbsolutePath(JSON.stringify(d)), false, 'descriptor must not carry absolute paths');
  assert.equal(JSON.stringify(d).includes('[REDACTED]'), false, 'descriptor must not be redacted');
  for (const key of Object.keys(api)) assert.ok(api[key] !== undefined, `barrel export ${key} missing`);
});

test('UT-02 canonicalJson, SHA-256, path redaction and evidence validation', () => {
  assert.equal(canonicalJson({ b: 1, a: [2, { d: 4, c: 3 }] }), '{"a":[2,{"c":3,"d":4}],"b":1}');
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(sha256Hex({ a: 1, b: 2 }), sha256Hex({ b: 2, a: 1 }));
  assert.equal(containsAbsolutePath(CANARY), true);
  assert.equal(containsAbsolutePath('\\\\srv\\share\\secret'), true);
  assert.equal(containsAbsolutePath('/home/secret/workspace'), true);
  assert.equal(containsAbsolutePath('/api/isolation/contract'), false);
  assert.equal(containsAbsolutePath(REMOTE), false);
  assert.equal(containsAbsolutePath(JSON.stringify(describeIsolationPolicyContract())), false);
  assert.equal(redactText(`${CANARY} /api/isolation/contract`), '[REDACTED] /api/isolation/contract');
  assert.ok(redactJson({ path: CANARY }).includes('[REDACTED]'));
  const good = [{ kind: 'digest', label: 'x', value: 'abc', source: 'ut' }];
  assert.ok(Object.isFrozen(sanitizeEvidenceRefs(good)));
  assert.equal(sanitizeEvidenceRefs([]), null);
  assert.equal(sanitizeEvidenceRefs([{ ...good[0], value: CANARY }]), null);
  assert.equal(sanitizeEvidenceRefs([{ kind: 'digest', label: 'x', value: '', source: 'ut' }]), null);
});

test('UT-03 classifyProjectTrust: trusted / untrusted / unknown and path-free reasons', () => {
  const trusted = classifyProjectTrust(TRUSTED_INPUT);
  assert.equal(trusted.trust, 'trusted');
  assert.equal(trusted.tier, 'T2');
  assert.ok(trusted.reasons.every((r) => typeof r.code === 'string' && typeof r.label === 'string'));
  assert.equal(trusted.digest, classifyProjectTrust(TRUSTED_INPUT).digest);
  assert.equal(JSON.stringify(trusted).includes('ichor\\trusted-project'), false);
  assert.equal(JSON.stringify(trusted).includes('ats415-ut-canary'), false);

  const untrusted = classifyProjectTrust({ ...TRUSTED_INPUT, path: CANARY, declaredTrust: 'untrusted' });
  assert.equal(untrusted.trust, 'untrusted');
  assert.equal(untrusted.tier, 'T0');
  assert.ok(untrusted.reasons.some((r) => r.code === 'DECLARED_UNTRUSTED'));
  assert.equal(JSON.stringify(untrusted).includes('ats415-ut-canary'), false);
  assert.notEqual(untrusted.digest, trusted.digest);

  const unknown = classifyProjectTrust({ path: CANARY });
  assert.equal(unknown.trust, 'unknown');
  assert.equal(unknown.tier, 'T1');
  assert.ok(unknown.reasons.some((r) => r.code === 'SOURCE_MISSING'));
  assert.equal(codeOf(() => classifyProjectTrust(null)), 'ISOLATION_POLICY_CLASSIFY_INVALID');
});

test('UT-04 classifyProjectTrust downgrades on dirty tree / disallowed source / non-allowlisted remote', () => {
  const cases = [
    [{ ...TRUSTED_INPUT, dirty: true }, 'DIRTY_WORKTREE'],
    [{ ...TRUSTED_INPUT, source: 'external-drop' }, 'SOURCE_NOT_ALLOWLISTED'],
    [{ ...TRUSTED_INPUT, gitRemote: 'https://example.invalid/evil.git' }, 'GIT_REMOTE_NOT_ALLOWLISTED'],
    [{ ...TRUSTED_INPUT, declaredTrust: 'sandbox' }, 'DECLARED_TRUST_INVALID'],
  ];
  for (const [input, code] of cases) {
    const result = classifyProjectTrust(input);
    assert.equal(result.trust, 'untrusted', `expected untrusted for ${code}`);
    assert.ok(result.reasons.some((r) => r.code === code), `missing reason ${code}`);
  }
  for (const field of ['path', 'declaredTrust', 'source', 'dirty', 'gitRemote']) {
    const rest = { ...TRUSTED_INPUT };
    delete rest[field];
    assert.equal(classifyProjectTrust(rest).trust, 'unknown', `missing ${field} must be unknown`);
  }
});

test('UT-05 planIsolation: allow-local only for trusted, block when isolation unverified', () => {
  const trusted = planIsolation({ trust: 'trusted', capabilities: HOST_CAPS });
  assert.equal(trusted.decision, 'allow-local');
  assert.equal(trusted.executionAllowed, true);
  assert.equal(trusted.isolationKind, 'none');
  assert.equal(trusted.errorCode, null);
  assert.equal(trusted.digest, planDigest(trusted));

  for (const trust of ['untrusted', 'unknown']) {
    const blocked = planIsolation({ trust, capabilities: HOST_CAPS });
    assert.equal(blocked.decision, 'block');
    assert.equal(blocked.executionAllowed, false);
    assert.equal(blocked.errorCode, 'ISOLATION_REQUIRED_UNAVAILABLE');
    assert.ok(blocked.reasons.some((r) => r.code === 'ISOLATION_REQUIRED_UNAVAILABLE'));
    assert.ok(blocked.reasons.some((r) => r.code === (trust === 'unknown' ? 'UNKNOWN_NOT_TRUSTED' : 'UNTRUSTED_LOCAL_FORBIDDEN')));
  }
  // unknown 即使在 local.allowed 下也绝不放行
  assert.equal(planIsolation({ trust: 'unknown', capabilities: HOST_CAPS }).decision, 'block');
  assert.equal(codeOf(() => planIsolation({ trust: 'root', capabilities: HOST_CAPS })), 'ISOLATION_POLICY_PLAN_INVALID');
  assert.equal(codeOf(() => planIsolation({ trust: 'trusted', capabilities: [] })), 'ISOLATION_POLICY_PLAN_INVALID');
});

test('UT-06 planIsolation: verified docker/vm + explicit non-privileged read-only policy required', () => {
  for (const [caps, kind] of [[VERIFIED_DOCKER, 'docker'], [VERIFIED_VM, 'vm']]) {
    for (const trust of ['untrusted', 'unknown']) {
      const plan = planIsolation({ trust, capabilities: caps, request: { operation: 'test', actor: 'ut' } });
      assert.equal(plan.decision, 'require-isolation');
      assert.equal(plan.executionAllowed, true);
      assert.equal(plan.isolationKind, kind);
      assert.ok(plan.reasons.some((r) => r.code === 'INJECTED_RUNNER_ONLY'));
    }
  }
  const badPolicies = [
    { ...VERIFIED_DOCKER, isolation: { ...VERIFIED_DOCKER.isolation, verified: false } },
    { ...VERIFIED_DOCKER, isolation: { ...VERIFIED_DOCKER.isolation, available: false } },
    { ...VERIFIED_DOCKER, isolation: { ...VERIFIED_DOCKER.isolation, kind: 'host' } },
    { ...VERIFIED_DOCKER, isolation: { ...VERIFIED_DOCKER.isolation, imagePolicy: { nonPrivileged: false, readOnly: true } } },
    { ...VERIFIED_DOCKER, isolation: { ...VERIFIED_DOCKER.isolation, imagePolicy: { nonPrivileged: true, readOnly: false } } },
    { ...VERIFIED_DOCKER, isolation: { ...VERIFIED_DOCKER.isolation, imagePolicy: null } },
  ];
  for (const caps of badPolicies) {
    const p = planIsolation({ trust: 'untrusted', capabilities: caps });
    assert.equal(p.decision, 'block', 'unverified or privileged isolation must block');
    assert.equal(p.executionAllowed, false);
    assert.equal(p.errorCode, 'ISOLATION_REQUIRED_UNAVAILABLE');
  }
  // 计划摘要覆盖 decision：篡改决策即失配
  const good = planIsolation({ trust: 'untrusted', capabilities: VERIFIED_DOCKER });
  const tampered = { ...good, decision: 'allow-local', isolationKind: 'none' };
  assert.notEqual(planDigest(tampered), good.digest);
});

test('UT-07 executeWithIsolation: runner required, evidence required, outcome decides result', async () => {
  const plan = planIsolation({ trust: 'untrusted', capabilities: VERIFIED_DOCKER });
  assert.equal(await executeWithIsolation(plan).catch((e) => e.code), 'ISOLATION_POLICY_RUNNER_UNAVAILABLE');
  assert.equal(await executeWithIsolation(plan, { runner: null }).catch((e) => e.code), 'ISOLATION_POLICY_RUNNER_UNAVAILABLE');

  const blocked = planIsolation({ trust: 'untrusted', capabilities: HOST_CAPS });
  assert.equal(
    await executeWithIsolation(blocked, { runner: () => okOutcome() }).catch((e) => e.code),
    'ISOLATION_POLICY_BYPASS_FORBIDDEN',
  );
  const tampered = { ...plan, decision: 'allow-local', isolationKind: 'none' };
  assert.equal(
    await executeWithIsolation(tampered, { runner: () => okOutcome() }).catch((e) => e.code),
    'ISOLATION_POLICY_PLAN_INVALID',
  );

  const badOutcomes = [
    { ok: true, evidenceRefs: okOutcome().evidenceRefs },
    { ok: true, digest: okOutcome().digest },
    { ok: true, digest: 'short', evidenceRefs: okOutcome().evidenceRefs },
    { ok: true, digest: okOutcome().digest, evidenceRefs: [] },
    { ok: true, digest: okOutcome().digest, evidenceRefs: [{ ...okOutcome().evidenceRefs[0], value: CANARY }] },
    { ok: 'yes', digest: okOutcome().digest, evidenceRefs: okOutcome().evidenceRefs },
  ];
  for (const raw of badOutcomes) {
    assert.equal(
      await executeWithIsolation(plan, { runner: () => raw }).catch((e) => e.code),
      'ISOLATION_POLICY_EVIDENCE_INVALID',
    );
  }

  let received = null;
  const passed = await executeWithIsolation(plan, {
    actor: 'ut-actor',
    runner: (ctx) => { received = ctx; return okOutcome('docker-pass'); },
  });
  assert.equal(passed.ok, true);
  assert.equal(passed.decision, 'require-isolation');
  assert.equal(passed.isolationKind, 'docker');
  assert.equal(passed.actor, 'ut-actor');
  assert.equal(passed.planDigest, plan.digest);
  assert.equal(received.planDigest, plan.digest);

  const failed = await executeWithIsolation(plan, { runner: () => ({ ...okOutcome('fail'), ok: false }) });
  assert.equal(failed.ok, false, 'runner outcome must drive the result');
  await assert.rejects(() => executeWithIsolation(null), { code: 'ISOLATION_POLICY_PLAN_INVALID' });
});

test('UT-08 bypass / forceLocal / runUntrustedLocally always throw BYPASS_FORBIDDEN', () => {
  for (const fn of [bypass, forceLocal, runUntrustedLocally]) {
    assert.equal(codeOf(() => fn()), 'ISOLATION_POLICY_BYPASS_FORBIDDEN');
    assert.equal(codeOf(() => fn({ trust: 'trusted', force: true })), 'ISOLATION_POLICY_BYPASS_FORBIDDEN');
  }
});

test('UT-09 handler routes, forbidden bypass, structured errors and redaction', async () => {
  const handler = createIsolationPolicyHandler({
    probe: () => VERIFIED_DOCKER,
    runners: { docker: () => okOutcome('handler') },
  });
  const contract = await mockCall(handler, 'GET', '/api/isolation/contract');
  assert.equal(contract.handled, true);
  assert.equal(contract.status, 200);
  assert.equal(contract.json.contract, ISOLATION_POLICY_CONTRACT_VERSION);
  assert.equal(containsAbsolutePath(contract.payload), false);

  const outside = await mockCall(handler, 'GET', '/api/other/contract');
  assert.equal(outside.handled, false);
  assert.equal(outside.status, 0);

  assert.equal((await mockCall(handler, 'POST', '/api/isolation/contract')).status, 405);
  assert.equal((await mockCall(handler, 'GET', '/api/isolation/classify')).status, 405);
  assert.equal((await mockCall(handler, 'GET', '/api/isolation/nope')).json.error, 'NOT_FOUND');

  const classified = await mockCall(handler, 'POST', '/api/isolation/classify', { ...TRUSTED_INPUT, path: CANARY });
  assert.equal(classified.status, 200);
  assert.equal(classified.json.trust, 'trusted');
  assert.equal(classified.payload.includes('ats415-ut-canary'), false);

  const planned = await mockCall(handler, 'POST', '/api/isolation/plan', {
    trust: 'untrusted', capabilities: HOST_CAPS,
  });
  assert.equal(planned.status, 200);
  assert.equal(planned.json.decision, 'block');
  assert.equal(planned.json.errorCode, 'ISOLATION_REQUIRED_UNAVAILABLE');

  const probed = await mockCall(handler, 'POST', '/api/isolation/plan', { declaredTrust: 'untrusted' });
  assert.equal(probed.json.decision, 'require-isolation', 'probe capabilities must be used when omitted');

  const executed = await mockCall(handler, 'POST', '/api/isolation/execute', {
    trust: 'untrusted', capabilities: VERIFIED_DOCKER, actor: 'u1',
  });
  assert.equal(executed.status, 200);
  assert.equal(executed.json.ok, true);
  assert.equal(executed.json.decision, 'require-isolation');

  const blockedExec = await mockCall(handler, 'POST', '/api/isolation/execute', {
    trust: 'untrusted', capabilities: HOST_CAPS,
  });
  assert.equal(blockedExec.status, 403);
  assert.equal(blockedExec.json.error, 'ISOLATION_REQUIRED_UNAVAILABLE');

  for (const route of ['/api/isolation/bypass', '/api/isolation/force-local']) {
    const res = await mockCall(handler, 'POST', route, {});
    assert.equal(res.status, 403);
    assert.deepEqual(res.json, { error: 'ISOLATION_POLICY_BYPASS_FORBIDDEN' });
    assert.equal((await mockCall(handler, 'GET', route)).status, 405);
  }

  const malformed = await mockCall(handler, 'POST', '/api/isolation/classify', undefined, '{bad json');
  assert.equal(malformed.status, 400);
  assert.deepEqual(malformed.json, { error: 'INVALID_REQUEST_BODY' });

  const tooLarge = await mockCall(handler, 'POST', '/api/isolation/classify', undefined, 'x'.repeat(1024 * 1024 + 8));
  assert.equal(tooLarge.status, 400);
  assert.deepEqual(tooLarge.json, { error: 'ISOLATION_POLICY_BODY_TOO_LARGE' });

  const exploding = createIsolationPolicyHandler({
    probe: () => { throw new Error(`internal stack mentioning ${CANARY}`); },
    runners: { docker: () => okOutcome() },
  });
  const crashed = await mockCall(exploding, 'POST', '/api/isolation/plan', { trust: 'untrusted' });
  assert.equal(crashed.status, 500);
  assert.deepEqual(crashed.json, { error: 'ISOLATION_POLICY_INTERNAL_ERROR' });
  assert.equal(crashed.payload.includes('ats415-ut-canary'), false);

  assert.equal(codeOf(() => createIsolationPolicyHandler(null)), 'ISOLATION_POLICY_REQUEST_INVALID');
  assert.equal(codeOf(() => createIsolationPolicyHandler({ runners: { docker: 'nope' } })), 'ISOLATION_POLICY_REQUEST_INVALID');
});
