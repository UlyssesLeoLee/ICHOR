/**
 * ATS-415 external-authorized-environment probe: real Docker daemon + real
 * isolated container execution on a Linux runner.
 *
 * This probe NEVER claims Windows npipe dockerDesktopLinuxEngine or WSL
 * availability. It only proves that on an authorized Linux host with a real
 * Docker daemon, the existing createIsolationPolicyHandler() closes the
 * untrusted-project -> verified docker isolation -> real controlled container
 * -> no-bypass loop end to end.
 *
 * Verdict PASS requires every check to succeed; any missing daemon, image,
 * runner or forbidden bypass failure produces FAIL (exit code 1).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createIsolationPolicyHandler } from '../../server/ai/isolation/index.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const CONTRACT = 'ai-isolation-docker-external/v1';
const WBS = 'ATS-415';
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const outRel = flag('out') || `docs/evidence/${WBS}/docker-external-linux.json`;
const image = flag('image') || 'alpine:3.20';
const outPath = path.isAbsolute(outRel) ? outRel : path.join(ROOT, outRel);

const checks = [];
function check(id, ok, detail) {
  checks.push({ id, ok: !!ok, detail: String(detail ?? '').slice(0, 1200) });
}

const docker = (cmd, timeout = 60000) => spawnSync('docker', cmd, {
  encoding: 'utf8', timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024,
});

let serverVersion = '';
let securityOptions = [];
let imageId = '';
let containerCaps = '';
let executionOutcome = null;
let bypassStatus = null;
let forceLocalStatus = null;

// 1. Real Docker daemon (never simulated).
const info = docker(['info', '--format', '{{json .}}']);
if (info.status === 0) {
  try {
    const parsed = JSON.parse(info.stdout);
    serverVersion = String(parsed.ServerVersion || '');
    securityOptions = Array.isArray(parsed.SecurityOptions) ? parsed.SecurityOptions : [];
  } catch { /* leave empty -> check fails */ }
}
check('DOCKER-daemon', !!serverVersion && process.platform === 'linux',
  `platform=${process.platform}, serverVersion=${serverVersion || '(missing)'}, ` +
  `securityOptions=${JSON.stringify(securityOptions)}`);

// 2. Real image availability (pull only if missing; no silent fallback).
let inspect = docker(['image', 'inspect', image, '--format', '{{.Id}}']);
if (inspect.status !== 0) {
  const pull = docker(['pull', image], 180000);
  check('DOCKER-image-pull', pull.status === 0,
    `pull ${image}: rc=${pull.status} ${(pull.stderr || '').trim().slice(-300)}`);
  inspect = docker(['image', 'inspect', image, '--format', '{{.Id}}']);
}
imageId = inspect.status === 0 ? (inspect.stdout || '').trim() : '';
check('DOCKER-image', /^sha256:[a-f0-9]{64}$/.test(imageId),
  `image=${image}, id=${imageId || '(missing)'}`);

// 3. Real Docker runner injected into the existing isolation handler.
const dockerRunner = async (spec) => {
  const script = [
    'printf "ats415-docker-external:"',
    'cat /proc/self/status | tr "\\n" ";"',
  ].join(' && ');
  const cmd = [
    'run', '--rm', '--network=none', '--read-only',
    '--cap-drop=ALL', '--security-opt=no-new-privileges',
    '--memory=128m', '--pids-limit=64', '--user=65534:65534',
    image, 'sh', '-c', script,
  ];
  const r = docker(cmd, 60000);
  const stdout = r.stdout || '';
  const capMatch = stdout.match(/CapEff:\s*([0-9a-f]+)/i);
  containerCaps = capMatch ? capMatch[1] : '';
  const ok = r.status === 0
    && stdout.startsWith('ats415-docker-external:')
    && !!capMatch
    && BigInt(`0x${containerCaps}`) === 0n;
  const digest = sha(`${stdout}|exit:${r.status}|image:${imageId}|plan:${spec.planDigest}`);
  return {
    ok,
    digest,
    evidenceRefs: [
      { kind: 'check', label: 'docker.exit', value: String(r.status), source: 'external-docker-runner' },
      { kind: 'digest', label: 'container.stdout.sha256', value: digest.slice(0, 24), source: 'external-docker-runner' },
      { kind: 'check', label: 'container.effectiveCaps', value: containerCaps || 'missing', source: 'external-docker-runner' },
      { kind: 'check', label: 'container.flags', value: 'network=none;read-only;cap-drop=ALL;no-new-privileges', source: 'external-docker-runner' },
    ],
  };
};

const VERIFIED_CAPABILITIES = {
  local: { available: true, allowed: true },
  isolation: {
    kind: 'docker', available: true, verified: true,
    imagePolicy: { nonPrivileged: true, readOnly: true },
  },
};

const handler = createIsolationPolicyHandler({
  probe: () => VERIFIED_CAPABILITIES,
  runners: { docker: dockerRunner },
});

async function withServer(fn) {
  const server = http.createServer((req, res) => {
    Promise.resolve(handler(req, res)).then((handled) => {
      if (!handled) { res.writeHead(404); res.end(); }
    }).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const base = `http://127.0.0.1:${addr.port}`;
  try { await fn(base); } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function post(base, route, body) {
  const r = await fetch(`${base}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
}

await withServer(async (base) => {
  const classify = await post(base, '/api/isolation/classify', {
    path: '/external/untrusted-fixture', declaredTrust: 'untrusted',
    source: 'local-untrusted', dirty: true,
    gitRemote: 'https://github.com/UlyssesLeoLee/ICHOR.git',
  });
  check('ISOLATION-classify', classify.status === 200 && classify.body.trust === 'untrusted',
    `status=${classify.status}, trust=${classify.body.trust}`);

  const plan = await post(base, '/api/isolation/plan', {
    trust: 'untrusted', capabilities: VERIFIED_CAPABILITIES,
  });
  check('ISOLATION-plan', plan.status === 200
    && plan.body.isolationKind === 'docker'
    && plan.body.executionAllowed === true
    && /^[a-f0-9]{64}$/.test(plan.body.digest || ''),
    `status=${plan.status}, decision=${plan.body.decision}, isolationKind=${plan.body.isolationKind}`);

  const exec = await post(base, '/api/isolation/execute', {
    trust: 'untrusted', capabilities: VERIFIED_CAPABILITIES,
    actor: 'external-docker-probe',
  });
  executionOutcome = exec.body;
  check('ISOLATION-real-docker-execution', exec.status === 200
    && exec.body.ok === true
    && exec.body.isolationKind === 'docker'
    && !!exec.body.outcomeDigest
    && Array.isArray(exec.body.evidenceRefs)
    && exec.body.evidenceRefs.length >= 3,
    `status=${exec.status}, ok=${exec.body.ok}, outcomeDigest=${exec.body.outcomeDigest || '(missing)'}, ` +
    `effectiveCaps=${containerCaps || '(missing)'}`);

  const bypass = await post(base, '/api/isolation/bypass', { plan: plan.body });
  bypassStatus = bypass.status;
  const force = await post(base, '/api/isolation/force-local', { plan: plan.body });
  forceLocalStatus = force.status;
  check('ISOLATION-no-bypass', bypass.status === 403
    && force.status === 403
    && bypass.body.error === 'ISOLATION_POLICY_BYPASS_FORBIDDEN'
    && force.body.error === 'ISOLATION_POLICY_BYPASS_FORBIDDEN',
    `bypass=${bypass.status}/${bypass.body.error}, force-local=${force.status}/${force.body.error}`);
});

// 4. Unverified host without capabilities must still block (no silent fallback).
const unverified = createIsolationPolicyHandler({
  probe: () => ({
    local: { available: true, allowed: true },
    isolation: { kind: 'docker', available: false, verified: false, diagnostics: ['daemonUnavailable'] },
  }),
  runners: {},
});
let blockedStatus = null;
let blockedCode = '';
{
  const srv = http.createServer((req, res) => {
    Promise.resolve(unverified(req, res)).then((handled) => {
      if (!handled) { res.writeHead(404); res.end(); }
    });
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const p = srv.address().port;
  try {
    const r = await post(`http://127.0.0.1:${p}`, '/api/isolation/execute', {
      trust: 'untrusted', actor: 'external-docker-probe',
    });
    blockedStatus = r.status;
    blockedCode = r.body.error || '';
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
}
check('ISOLATION-unverified-still-blocks', blockedStatus === 403
  && blockedCode === 'ISOLATION_REQUIRED_UNAVAILABLE',
  `status=${blockedStatus}, code=${blockedCode}`);

const verdict = checks.length && checks.every((c) => c.ok) ? 'PASS' : 'FAIL';
const out = {
  contract: CONTRACT,
  wbs: WBS,
  head: (spawnSync('git', ['-C', ROOT, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).stdout || '').trim(),
  environment: {
    platform: process.platform,
    release: process.release?.name || '',
    arch: process.arch,
    runner: process.env.GITHUB_ACTIONS === 'true' ? 'github-actions' : 'manual',
    dockerServerVersion: serverVersion,
    dockerSecurityOptions: securityOptions,
    image,
    imageId,
  },
  checks,
  executionOutcome,
  verdict,
  honestBoundary: '本证据仅证明授权 Linux 外部 Runner 上真实 Docker 守护进程与容器隔离执行闭环；' +
    'Windows npipe dockerDesktopLinuxEngine、wsl.exe 安全策略阻断、真实外部 IdP/S3/GitHub 生产多租户、' +
    '签名证书与试点 UAT 仍未在本机验证，需另取授权环境证据或具名人工风险豁免。',
};
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(out, null, 2) + '\n', 'utf8');
console.log(`${WBS} external Docker probe ${verdict} (${checks.filter((c) => c.ok).length}/${checks.length}) -> ${path.relative(ROOT, outPath)}`);
for (const c of checks) console.log(`  ${c.ok ? 'PASS' : 'FAIL'}  ${c.id}: ${c.detail.slice(0, 220)}`);
process.exitCode = verdict === 'PASS' ? 0 : 1;
