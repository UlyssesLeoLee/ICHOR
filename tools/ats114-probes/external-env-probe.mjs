#!/usr/bin/env node
/**
 * ATS-114 external authorized-environment probes for the 3 ST items that CANNOT
 * be sealed on a single win32 development host:
 *
 *   ST-013  物理断网下的离线工作
 *   ST-014  同 LAN 第二台物理主机访问拒绝
 *   ST-020  Linux / macOS 便携 UI 启动与本地工程导入
 *
 * Design rule: every verdict is derived from executed checks against the REAL
 * environment of the host running this script. Missing attestation, wrong
 * platform, reachable "offline" network, or a reachable remote port produce
 * FAIL / BLOCKED -- never PASS. The script is intended to be run by a named
 * human in the authorized environment described in
 * docs/evidence/ATS-114/EXTERNAL-ST-RUNBOOK.md.
 *
 * Usage:
 *   node tools/ats114-probes/external-env-probe.mjs --case ST-013 \
 *     --attested-by "真实姓名" --physical-offline --out docs/evidence/ATS-114/st-013-physical-offline.json
 *   node tools/ats114-probes/external-env-probe.mjs --case ST-014 \
 *     --attested-by "真实姓名" --bridge-host <HOSTNAME> --target <LAN_IP> [--port <PORT>] \
 *     --out docs/evidence/ATS-114/st-014-lan-peer.json
 *   node tools/ats114-probes/external-env-probe.mjs --case ST-020 \
 *     --out docs/evidence/ATS-114/st-020-<os>.json
 */
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from '../../tests/helpers/free-port.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CONTRACT = 'ai-test-studio/ats114-external-env/v1';

function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue;
    const key = argv[i].slice(2);
    if (key === 'physical-offline' || key === 'selfcheck-local') { flags[key] = true; continue; }
    const value = argv[++i];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`--${key} requires a value`);
    }
    flags[key] = value;
  }
  return flags;
}

const BOT_RE = /(?:^|[\s:_\-/])(ai|bot|auto|agent|local-qa|system|claude|codebuddy|test|qa-bot)(?:$|[\s:_\-/])/i;
const PLACEHOLDER_RE = /(?:<[^>]+>|待填写|待定|模板|Template|XXX|anonymous|TBD)/i;
function namedHuman(name) {
  const s = String(name ?? '').trim();
  return s.length >= 2 && s.length <= 40
    && /[\u4e00-\u9fffA-Za-z]/.test(s)
    && !BOT_RE.test(s) && !PLACEHOLDER_RE.test(s) ? s : null;
}

function git(...args) {
  const r = spawnSync('git', ['-C', ROOT, ...args], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

function defaultBridgePort() {
  const src = fs.readFileSync(path.join(ROOT, 'server/index.mjs'), 'utf8');
  const m = /const\s+PORT\s*=\s*Number\(process\.env\.ATS_PORT\s*\|\|\s*(\d+)\)/.exec(src);
  if (!m) throw new Error('cannot derive default bridge port from server/index.mjs');
  return Number(m[1]);
}

function environment() {
  const interfaces = Object.entries(os.networkInterfaces()).map(([name, list]) => ({
    name,
    addresses: (list || []).map((a) => ({
      family: a.family, address: a.address, internal: !!a.internal, netmask: a.netmask || null,
    })),
  }));
  let uname = null;
  try { uname = execFile('uname', ['-a']); } catch {}
  return {
    platform: process.platform, arch: process.arch, release: os.release(),
    node: process.version, hostname: os.hostname(), cpus: os.cpus().length,
    uname, interfaces,
  };
}

function execFile(bin, args, timeout = 5000) {
  const r = spawnSync(bin, args, { encoding: 'utf8', timeout, windowsHide: true });
  if (r.status !== 0) throw new Error(`${bin} ${args.join(' ')} rc=${r.status}: ${(r.stderr || '').trim().slice(0, 200)}`);
  return r.stdout.trim();
}

function ipv4NonLoopback(env) {
  const found = [];
  for (const iface of env.interfaces) {
    for (const a of iface.addresses) {
      if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) {
        found.push({ interface: iface.name, address: a.address, netmask: a.netmask });
      }
    }
  }
  return found;
}

function ipToInt(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function sameSubnet(a, b, prefix) {
  const x = ipToInt(a), y = ipToInt(b);
  if (x === null || y === null || prefix < 1 || prefix > 32) return false;
  const mask = prefix === 32 ? 0xffffffff : (0xffffffff << (32 - prefix)) >>> 0;
  return (x & mask) === (y & mask);
}

function tcpConnect(host, port, timeoutMs = 3500) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const done = (ok, code, detail) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ ok, code, detail });
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true, 'CONNECTED', 'TCP connection succeeded'));
    socket.once('timeout', () => done(false, 'ETIMEDOUT', 'TCP connect timed out'));
    socket.once('error', (e) => done(false, e.code || 'ERROR', e.message));
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitReady(port, proc) {
  for (let i = 0; i < 250; i++) {
    if (proc && proc.exitCode !== null) return false;
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) return true;
    } catch {}
    await sleep(40);
  }
  return false;
}

function makeFixture(dir) {
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'external-st-fixture', private: true }), 'utf8');
  fs.writeFileSync(path.join(dir, 'playwright.config.ts'),
    "import { defineConfig } from '@playwright/test';\nexport default defineConfig({ testDir: './tests', timeout: 45000, retries: 0 });\n", 'utf8');
  fs.writeFileSync(path.join(dir, 'tests', 'offline.spec.ts'),
    "import { test, expect } from '@playwright/test';\n" +
    "test('本地离线用例 @REQ-001', async ({ page }) => {\n" +
    "  await page.setContent('<h1 id=\"t\">offline-ok</h1>');\n" +
    "  await expect(page.locator('#t')).toHaveText('offline-ok');\n" +
    "});\n", 'utf8');
  fs.mkdirSync(path.join(dir, '.aitest'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.aitest', 'requirements.json'),
    JSON.stringify([{ uid: 'REQ-001', title: '本地可用', status: 'approved', type: 'functional' }], null, 2), 'utf8');
  const g = (...args) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' });
  g('init', '-q');
  fs.writeFileSync(path.join(dir, '.git', 'info', 'exclude'), 'node_modules/\n', 'utf8');
  const modules = path.join(ROOT, 'examples', 'real-browser-fixture', 'node_modules');
  if (fs.existsSync(modules)) {
    try { fs.symlinkSync(modules, path.join(dir, 'node_modules'), 'junction'); } catch {}
  }
  g('add', '-A');
  g('-c', 'user.name=local-qa', '-c', 'user.email=local-qa@localhost', 'commit', '-qm', 'external ST fixture');
  return dir;
}

async function startBridge(tmp) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const proc = spawn(process.execPath, ['server/index.mjs'], {
    cwd: ROOT,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: path.join(tmp, 'state') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  proc.stderr.on('data', (b) => { stderr += b.toString(); });
  proc.stdout.on('data', () => {});
  if (!await waitReady(port, proc)) {
    proc.kill();
    throw new Error(`bridge did not boot (exit=${proc.exitCode}, signal=${proc.signalCode}): ${stderr.slice(-6000)}`);
  }
  const token = (await (await fetch(`${base}/api/session`)).json()).token;
  const api = async (endpoint, method = 'GET', data) => {
    const r = await fetch(base + endpoint, {
      method, headers: { 'X-ATS-Token': token, 'Content-Type': 'application/json' },
      body: data ? JSON.stringify(data) : undefined,
      signal: AbortSignal.timeout(60000),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  return { proc, port, base, api };
}

async function stopBridge(bridge) {
  if (!bridge?.proc || bridge.proc.exitCode !== null) return;
  bridge.proc.kill();
  await Promise.race([new Promise((r) => bridge.proc.once('exit', r)), sleep(3000)]);
  if (bridge.proc.exitCode === null) bridge.proc.kill('SIGKILL');
}

async function browserModule() {
  const override = process.env.PLAYWRIGHT_MODULE_PATH;
  if (override) return createRequire(path.join(override, 'package.json'))('@playwright/test');
  const local = path.join(ROOT, 'examples', 'real-browser-fixture', 'package.json');
  if (fs.existsSync(local)) return createRequire(local)('@playwright/test');
  return createRequire(path.join(ROOT, 'package.json'))('@playwright/test');
}

async function localWorkflow(tmp, bridge) {
  const fixture = makeFixture(path.join(tmp, 'fixture'));
  const added = await bridge.api('/api/projects', 'POST', { path: fixture });
  if (added.status !== 201) throw new Error(`add project: ${added.status} ${JSON.stringify(added.body)}`);
  const id = added.body.project.id;
  await bridge.api(`/api/projects/${id}/trust`, 'POST', {
    trust: 'trusted', acknowledge: ['script-execution', 'trace-evidence'],
  });
  const catalog = await bridge.api(`/api/projects/${id}/tests`);
  const tests = catalog.body?.tests || [];
  if (tests.length < 1) throw new Error('project discovery returned 0 tests');

  const started = await bridge.api(`/api/projects/${id}/run`, 'POST', {});
  const runId = started.body?.run?.id || started.body?.id;
  if (!runId) throw new Error(`run start failed: ${started.status} ${JSON.stringify(started.body)}`);
  let run = null;
  for (let i = 0; i < 240; i++) {
    const r = await bridge.api(`/api/runs/${runId}`);
    run = r.body?.run || null;
    if (run && ['passed', 'failed', 'error', 'cancelled', 'interrupted'].includes(run.status)) break;
    await sleep(250);
  }
  if (run?.status !== 'passed') throw new Error(`local run not passed: ${run?.status}`);

  const { chromium } = await browserModule();
  const browser = await chromium.launch();
  const pageErrors = [];
  try {
    const page = await browser.newPage();
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await page.goto(bridge.base + '/fallback.html', { waitUntil: 'load' });
    await page.locator('#path').fill(fixture);
    await page.locator('#add').click();
    await page.waitForFunction(() => document.querySelectorAll('#tests .item').length > 0, { timeout: 20000 });
    const shown = await page.locator('#tests .item').allInnerTexts();
    if (!shown.some((s) => s.includes('本地离线用例'))) throw new Error('imported case not visible in UI');
    if (pageErrors.length) throw new Error(`page errors: ${pageErrors.join('; ')}`);
    return { fixture, projectId: id, discoveredTests: tests.length, runId, runStatus: run.status, uiCases: shown.length, pageErrors };
  } finally {
    await browser.close();
  }
}

async function caseST013(flags, env, checks) {
  const operator = namedHuman(flags['attested-by']);
  checks.push({
    id: 'ST-013-attestation', ok: !!operator && flags['physical-offline'] === true,
    detail: operator
      ? `attestedBy=${operator}, physicalOfflineFlag=${flags['physical-offline'] === true}`
      : 'named human attestation (--attested-by) and --physical-offline are both required',
  });
  let dnsCode = 'SKIPPED';
  try { await dns.lookup('example.com'); dnsCode = 'RESOLVED'; }
  catch (e) { dnsCode = e.code || 'ERROR'; }
  checks.push({
    id: 'ST-013-offline-dns', ok: ['ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH'].includes(dnsCode),
    detail: `dns.lookup(example.com)=${dnsCode}`,
  });
  const tcp = await tcpConnect('1.1.1.1', 443, 3500);
  checks.push({
    id: 'ST-013-offline-tcp', ok: !tcp.ok && ['ECONNREFUSED', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'EHOSTDOWN'].includes(tcp.code),
    detail: `tcp 1.1.1.1:443 => ${tcp.code}: ${tcp.detail}`,
  });
  const nonLoopback = ipv4NonLoopback(env);
  checks.push({
    id: 'ST-013-interface-audit', ok: true,
    detail: `non-loopback IPv4 interfaces=${JSON.stringify(nonLoopback)} (informational; virtual adapters may remain up)`,
  });
  if (!checks.every((c) => c.ok)) return { skippedLocalWorkflow: true };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ats114-st013-'));
  let bridge;
  try {
    bridge = await startBridge(tmp);
    const wf = await localWorkflow(tmp, bridge);
    checks.push({
      id: 'ST-013-local-workflow', ok: true,
      detail: `health=200, import+trust OK, tests=${wf.discoveredTests}, run=${wf.runId} status=${wf.runStatus}, uiCases=${wf.uiCases}, pageErrors=0`,
    });
    return { workflow: wf };
  } catch (e) {
    checks.push({ id: 'ST-013-local-workflow', ok: false, detail: e.message.slice(0, 400) });
    return {};
  } finally {
    await stopBridge(bridge);
  }
}

async function caseST014(flags, env, checks) {
  const operator = namedHuman(flags['attested-by']);
  const target = flags.target;
  const targetIp = ipToInt(target || '');
  const bridgeHost = flags['bridge-host'];
  checks.push({
    id: 'ST-014-attestation', ok: !!operator,
    detail: operator ? `attestedBy=${operator} (second physical LAN host operator)` : 'named human --attested-by required',
  });
  const allLocalAddresses = new Set(env.interfaces.flatMap((i) => i.addresses.map((a) => a.address)));
  const isLocalAddress = targetIp !== null && allLocalAddresses.has(target);
  checks.push({
    id: 'ST-014-remote-address', ok: targetIp !== null && !isLocalAddress && !target.startsWith('127.'),
    detail: `target=${target || '(missing)'}, belongsToThisHost=${isLocalAddress} (local addresses cannot serve as a second LAN host)`,
  });
  let resolved = [];
  try { resolved = await dns.lookup(bridgeHost || '', { all: true }); } catch {}
  const resolvedToTarget = resolved.some((r) => r.address === target);
  checks.push({
    id: 'ST-014-peer-identity', ok: !!bridgeHost && bridgeHost.toLowerCase() !== env.hostname.toLowerCase() && resolvedToTarget,
    detail: `localHost=${env.hostname}, bridgeHost=${bridgeHost || '(missing)'}, dnsLookup=${JSON.stringify(resolved.map((r) => r.address))}, matchesTarget=${resolvedToTarget}`,
  });
  const prefix = Number(flags.prefix ?? 24);
  const localIpv4 = ipv4NonLoopback(env);
  const sameLan = localIpv4.some((a) => sameSubnet(a.address, target, prefix));
  checks.push({
    id: 'ST-014-same-lan', ok: sameLan,
    detail: `prefix=/${prefix}, local=${JSON.stringify(localIpv4.map((a) => a.address))}, target=${target}, sameSubnet=${sameLan}`,
  });
  const port = Number(flags.port || defaultBridgePort());
  const tcp = await tcpConnect(target, port, 4000);
  checks.push({
    id: 'ST-014-tcp-refused', ok: !tcp.ok && ['ECONNREFUSED', 'ETIMEDOUT'].includes(tcp.code),
    detail: `tcp ${target}:${port} => ${tcp.code}: ${tcp.detail}`,
  });
  let httpDetail = 'skipped (TCP already failed)';
  let httpOk = false;
  if (!tcp.ok) {
    try {
      const r = await fetch(`http://${target}:${port}/api/health`, { signal: AbortSignal.timeout(3000) });
      const body = await r.text();
      httpDetail = `unexpected HTTP ${r.status}: ${body.slice(0, 120)}`;
    } catch (e) {
      httpOk = true;
      httpDetail = `health request rejected: ${e.cause?.code || e.name}`;
    }
  } else {
    httpDetail = 'TCP connected; refusing to claim remote-access denial';
  }
  checks.push({ id: 'ST-014-http-denied', ok: httpOk, detail: httpDetail });
  return { target, port, localIpv4 };
}

async function caseST020(flags, env, checks) {
  const selfcheck = flags['selfcheck-local'] === true;
  if (!selfcheck) {
    const osOk = env.platform === 'linux' || env.platform === 'darwin';
    checks.push({
      id: 'ST-020-os', ok: osOk,
      detail: `platform=${env.platform} (requires linux or darwin real host), release=${env.release}, arch=${env.arch}`,
    });
    const major = Number(process.versions.node.split('.')[0]);
    checks.push({ id: 'ST-020-node22', ok: major >= 22, detail: `node=${process.version}` });
  } else {
    checks.push({
      id: 'SELFCHECK-scope', ok: true,
      detail: 'probe local workflow self-check only; NEVER an ST-020 PASS (platform gates intentionally skipped)',
    });
  }
  if (!checks.every((c) => c.ok)) return { skippedLocalWorkflow: true };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ats114-st020-'));
  let bridge;
  try {
    bridge = await startBridge(tmp);
    const wf = await localWorkflow(tmp, bridge);
    checks.push({
      id: 'ST-020-ui-import-and-run', ok: true,
      detail: `health=200, import+trust OK, tests=${wf.discoveredTests}, run=${wf.runId} status=${wf.runStatus}, uiCases=${wf.uiCases}, pageErrors=0`,
    });
    return { workflow: wf };
  } catch (e) {
    checks.push({ id: 'ST-020-ui-import-and-run', ok: false, detail: e.message.slice(0, 400) });
    return {};
  } finally {
    await stopBridge(bridge);
  }
}

async function main() {
  const flags = parseArgs(process.argv.slice(2));
  const id = flags.case;
  if (!['ST-013', 'ST-014', 'ST-020'].includes(id)) {
    console.error('Usage: --case ST-013|ST-014|ST-020 [--out <path>] [case-specific flags]');
    process.exitCode = 2;
    return;
  }
  const env = environment();
  const checks = [];
  let extra = {};
  if (id === 'ST-013') extra = await caseST013(flags, env, checks);
  else if (id === 'ST-014') extra = await caseST014(flags, env, checks);
  else extra = await caseST020(flags, env, checks);

  const allOk = checks.length > 0 && checks.every((c) => c.ok);
  const selfcheck = id === 'ST-020' && flags['selfcheck-local'] === true;
  const verdict = allOk ? (selfcheck ? 'SELFCHECK' : 'PASS') : 'FAIL';
  const out = {
    contract: CONTRACT,
    case: id,
    selfcheckLocal: selfcheck,
    timestamp: new Date().toISOString(),
    head: git('rev-parse', '--short', 'HEAD'),
    branch: git('rev-parse', '--abbrev-ref', 'HEAD'),
    verdict,
    environment: env,
    checks,
    ...extra,
    honestBoundary: '仅在对应授权环境真实执行并通过全部检查后才是有效证据；单机回环仿真与 --selfcheck-local 的 SELFCHECK 结果不可替代物理断网、跨主机或 macOS/Linux 实机验收，不得改写为 ST PASS。',
  };
  const outPath = path.resolve(ROOT, flags.out || `docs/evidence/ATS-114/external-${id.toLowerCase()}.json`);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2) + '\n', 'utf8');
  console.log(`${id} ${verdict} (${checks.filter((c) => c.ok).length}/${checks.length} checks) -> ${path.relative(ROOT, outPath)}`);
  for (const c of checks) console.log(`  ${c.ok ? 'PASS' : 'FAIL'}  ${c.id}: ${c.detail}`);
  process.exitCode = verdict === 'PASS' || verdict === 'SELFCHECK' ? 0 : 1;
}

await main();
