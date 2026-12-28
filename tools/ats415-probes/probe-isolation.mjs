#!/usr/bin/env node
/**
 * ATS-415 只读实测探针：ai-isolation-policy/v1 + 真实宿主能力只读探测。
 *
 * 绝对不启动 Docker 守护进程、绝对不调用 wsl.exe（宿主安全策略黑名单）。
 * 仅只读检查 npipe 存在性与 wsl.exe 文件存在性，如实记录
 * `daemonUnavailable` / `wslBlockedByPolicy`。
 */
import {
  bypass, classifyProjectTrust, containsAbsolutePath, describeIsolationPolicyContract,
  executeWithIsolation, forceLocal, ISOLATION_POLICY_CONTRACT_VERSION,
  ISOLATION_POLICY_ERROR_CODES, planIsolation, runUntrustedLocally, sha256Hex,
} from '../../server/ai/isolation/index.mjs';
import { probeHostCapabilities } from './host-capabilities.mjs';

const TRUSTED_PATH = 'C:\\ats415-probe\\trusted-workspace';
const CANARY = 'C:\\ats415-probe-canary\\never-echo-this';
const REMOTE = 'https://github.com/UlyssesLeoLee/ICHOR.git';

const checks = [];
async function check(name, fn) {
  try {
    const detail = await fn();
    checks.push({ name, ok: true, detail });
    console.log(`[PASS] ${name} ${detail}`);
  } catch (e) {
    checks.push({ name, ok: false, detail: String(e?.message ?? e) });
    console.log(`[FAIL] ${name} ${String(e?.message ?? e)}`);
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
const codeOf = (fn) => {
  try { fn(); return null; } catch (e) { return e?.code ?? null; }
};

console.log('=== ATS-415 isolation policy feasibility probe (read-only) ===');
console.log(`node      : ${process.version}`);
console.log(`platform  : ${process.platform} ${process.arch}`);
console.log('commands  : NONE -- read-only capability probe, no docker/wsl invocation');

await check('P1 contract version, error codes and path-free description', () => {
  const d = describeIsolationPolicyContract();
  assert(d.contract === 'ai-isolation-policy/v1', 'wrong contract version');
  assert(ISOLATION_POLICY_ERROR_CODES.includes('ISOLATION_REQUIRED_UNAVAILABLE'), 'missing block code');
  assert(ISOLATION_POLICY_ERROR_CODES.includes('ISOLATION_POLICY_BYPASS_FORBIDDEN'), 'missing bypass code');
  assert(!containsAbsolutePath(JSON.stringify(d)), 'contract description contains an absolute path');
  return `contract=${d.contract} codes=${d.errorCodes.length}`;
});

await check('P2 trust classification: trusted / untrusted / unknown with no path echo', () => {
  const trusted = classifyProjectTrust({
    path: TRUSTED_PATH, declaredTrust: 'trusted', source: 'local-trusted',
    dirty: false, gitRemote: REMOTE,
  });
  const untrusted = classifyProjectTrust({
    path: TRUSTED_PATH, declaredTrust: 'untrusted', source: 'local-trusted',
    dirty: false, gitRemote: REMOTE,
  });
  const unknown = classifyProjectTrust({ path: TRUSTED_PATH });
  assert(trusted.trust === 'trusted' && trusted.tier === 'T2', 'trusted misclassified');
  assert(untrusted.trust === 'untrusted' && untrusted.tier === 'T0', 'untrusted misclassified');
  assert(unknown.trust === 'unknown' && unknown.tier === 'T1', 'unknown misclassified');
  for (const r of [trusted, untrusted, unknown]) {
    assert(!JSON.stringify(r).includes('ats415-probe'), 'path leaked in classification');
    assert(r.reasons.every((x) => typeof x.code === 'string' && typeof x.label === 'string'), 'bad reason shape');
  }
  return `trusted=${trusted.trust} untrusted=${untrusted.trust} unknown=${unknown.trust}`;
});

await check('P3 dirty tree / unknown source / non-allowlisted remote downgrade', () => {
  const base = { path: TRUSTED_PATH, declaredTrust: 'trusted', source: 'local-trusted', dirty: false, gitRemote: REMOTE };
  const cases = [
    { ...base, dirty: true, expect: 'DIRTY_WORKTREE' },
    { ...base, source: 'external-zip', expect: 'SOURCE_NOT_ALLOWLISTED' },
    { ...base, gitRemote: 'https://example.invalid/other.git', expect: 'GIT_REMOTE_NOT_ALLOWLISTED' },
    { ...base, declaredTrust: 'untrusted', expect: 'DECLARED_UNTRUSTED' },
  ];
  for (const { expect, ...input } of cases) {
    const r = classifyProjectTrust(input);
    assert(r.trust === 'untrusted', `expected untrusted for ${expect}`);
    assert(r.reasons.some((x) => x.code === expect), `missing reason ${expect}`);
  }
  return '4/4 downgrade reasons present';
});

await check('P4 real host capability probe records daemonUnavailable / wslBlockedByPolicy', () => {
  const caps = probeHostCapabilities();
  assert(caps.readOnly === true && caps.invokedCommands.length === 0, 'probe is not read-only');
  assert(caps.host.wslInvoked === false, 'wsl.exe must never be invoked');
  assert(caps.isolation.diagnostics.includes('daemonUnavailable'), 'missing daemonUnavailable');
  if (process.platform === 'win32') {
    assert(caps.isolation.diagnostics.includes('wslBlockedByPolicy'), 'missing wslBlockedByPolicy');
  }
  assert(caps.isolation.available === false || caps.isolation.verified === false, 'host isolation must not be claimed verified');
  return `platform=${process.platform} diagnostics=${caps.isolation.diagnostics.join(',')}`;
});

await check('P5 non-trusted projects block under real host capabilities', () => {
  const caps = probeHostCapabilities();
  for (const trust of ['untrusted', 'unknown']) {
    const plan = planIsolation({ trust, capabilities: caps });
    assert(plan.decision === 'block' && plan.executionAllowed === false, `${trust} was not blocked`);
    assert(plan.errorCode === 'ISOLATION_REQUIRED_UNAVAILABLE', 'wrong block error code');
    assert(plan.reasons.some((x) => x.code === 'ISOLATION_REQUIRED_UNAVAILABLE'), 'missing block reason code');
  }
  const trusted = planIsolation({ trust: 'trusted', capabilities: caps });
  assert(trusted.decision === 'allow-local' && trusted.executionAllowed === true, 'trusted local not allowed');
  return 'untrusted=block unknown=block trusted=allow-local';
});

await check('P6 verified isolation + non-privileged read-only image policy is required', () => {
  const verified = {
    local: { available: true, allowed: true },
    isolation: { kind: 'vm', available: true, verified: true, imagePolicy: { nonPrivileged: true, readOnly: true } },
  };
  const ready = planIsolation({ trust: 'untrusted', capabilities: verified });
  assert(ready.decision === 'require-isolation' && ready.executionAllowed === true, 'verified isolation refused');
  assert(ready.isolationKind === 'vm', 'wrong isolation kind');
  for (const bad of [
    { ...verified, isolation: { ...verified.isolation, verified: false } },
    { ...verified, isolation: { ...verified.isolation, imagePolicy: { nonPrivileged: false, readOnly: true } } },
    { ...verified, isolation: { ...verified.isolation, imagePolicy: { nonPrivileged: true, readOnly: false } } },
    { ...verified, isolation: { ...verified.isolation, kind: 'host-shell' } },
  ]) {
    const p = planIsolation({ trust: 'unknown', capabilities: bad });
    assert(p.decision === 'block', 'unverified / privileged isolation let through');
  }
  const unknown = planIsolation({ trust: 'unknown', capabilities: verified });
  assert(unknown.decision === 'require-isolation', 'unknown refused even with verified isolation');
  return 'require-isolation only with verified non-privileged read-only policy';
});

await check('P7 injected runner outcome & evidence requirements', async () => {
  const plan = planIsolation({
    trust: 'untrusted',
    capabilities: {
      isolation: { kind: 'docker', available: true, verified: true, imagePolicy: { nonPrivileged: true, readOnly: true } },
    },
  });
  assert(codeOf(() => bypass()) === 'ISOLATION_POLICY_BYPASS_FORBIDDEN', 'bypass not forbidden');
  assert(codeOf(() => forceLocal()) === 'ISOLATION_POLICY_BYPASS_FORBIDDEN', 'forceLocal not forbidden');
  assert(codeOf(() => runUntrustedLocally()) === 'ISOLATION_POLICY_BYPASS_FORBIDDEN', 'runUntrustedLocally not forbidden');
  const okRunner = () => ({
    ok: true, digest: sha256Hex('probe-outcome'),
    evidenceRefs: [{ kind: 'digest', label: 'outcome', value: sha256Hex('probe-outcome').slice(0, 24), source: 'probe' }],
  });
  const run = await executeWithIsolation(plan, { runner: okRunner, actor: 'probe' });
  assert(run.ok === true && run.decision === 'require-isolation', 'runner outcome ignored');
  return `outcomeDigest=${run.outcomeDigest.slice(0, 12)}...`;
});

await check('P8 canonical digest determinism and path redaction', () => {
  const a = classifyProjectTrust({
    path: CANARY, declaredTrust: 'trusted', source: 'local-trusted', dirty: false, gitRemote: REMOTE,
  });
  const b = classifyProjectTrust({
    path: TRUSTED_PATH, declaredTrust: 'trusted', source: 'local-trusted', dirty: false, gitRemote: REMOTE,
  });
  assert(a.digest !== b.digest, 'path digest must depend on path');
  assert(!JSON.stringify(a).includes('ats415-probe-canary'), 'canary path leaked');
  assert(a.digest === classifyProjectTrust({
    path: CANARY, declaredTrust: 'trusted', source: 'local-trusted', dirty: false, gitRemote: REMOTE,
  }).digest, 'digest is not deterministic');
  return `digest=${a.digest.slice(0, 12)}... no-canary=true`;
});

const passed = checks.filter((c) => c.ok).length;
console.log(`PROBE pass: ${passed} / ${checks.length}`);
if (passed !== checks.length) process.exitCode = 1;
