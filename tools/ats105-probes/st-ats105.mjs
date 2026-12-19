/**
 * ATS-105 ST: the acceptance scenarios end-to-end, on real processes.
 *
 * WBS acceptance: 重复启动、占端口、异常退出均给出诊断；主窗口退出后子进程回收。
 * Each scenario runs against the REAL Bridge (freePort + ATS_DATA_DIR +
 * ATS_PORT) or the desktop-shell-isomorphic harness; nothing is mocked.
 *
 * Usage: node tools/ats105-probes/st-ats105.mjs
 * Output ends with "ST pass: N / N"; exit code 0 only when all pass.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freePort } from '../../tests/helpers/free-port.mjs';
import { SidecarManager, listenWithDiagnostics } from '../../server/sidecar.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PROBES = path.join(ROOT, 'tools', 'ats105-probes');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats105-st-'));
const managers = [];
const loose = [];

const alive = (pid) => {
  try { process.kill(pid, 0); return true; }
  catch (e) { return e.code === 'EPERM'; }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const killTreePid = (pid) => {
  const r = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
  if (r.error) throw r.error;
};
async function waitGone(pids, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pids.every((p) => !alive(p))) return true;
    await sleep(100);
  }
  return pids.every((p) => !alive(p));
}
async function waitHealthy(port, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) return true;
    } catch { /* retry */ }
    await sleep(100);
  }
  return false;
}
function managedBridge(port, dataDir, logFile, name) {
  const m = new SidecarManager({
    args: ['server/index.mjs'], cwd: ROOT,
    env: { ATS_PORT: String(port), ATS_DATA_DIR: dataDir },
    logFile, name
  });
  managers.push(m);
  return m;
}

const results = [];
async function scenario(id, title, fn) {
  try {
    await fn();
    results.push([id, true]);
    console.log(`[PASS] ${id} ${title}`);
  } catch (e) {
    results.push([id, false]);
    console.log(`[FAIL] ${id} ${title}\n  ${e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n  ') : e}`);
  }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

console.log('=== ATS-105 ST (acceptance scenarios, real processes) ===');
console.log(`node     : ${process.version}`);
console.log(`platform : ${process.platform} ${process.arch}`);

await scenario('ST-105-1', '缺 node：结构化启动诊断（不再静默）', async () => {
  const logFile = path.join(dir, 'st1.log');
  const m = new SidecarManager({ command: `node-missing-st-${process.pid}`, logFile, name: 'st1' });
  managers.push(m);
  const got = new Promise((resolve) => m.on('diagnostic', resolve));
  m.start();
  const d = await Promise.race([got, sleep(10_000).then(() => { throw new Error('no diagnostic'); })]);
  assert(d.kind === 'spawn-failure' && d.errno === 'ENOENT', 'structured ENOENT diagnosis');
  assert(d.recovery.length >= 1, 'recovery guidance');
  assert(/spawn-failure/.test(fs.readFileSync(logFile, 'utf8')), 'diagnosis on disk');
  await m.stop();
});

await scenario('ST-105-2', '占端口：真实 Bridge 拒绝启动 + 结构化 port-conflict 诊断', async () => {
  const port = await freePort();
  const blocker = net.createServer();
  await new Promise((resolve, reject) => { blocker.once('error', reject); blocker.listen(port, '127.0.0.1', resolve); });
  try {
    const logFile = path.join(dir, 'st2.log');
    const m = managedBridge(port, path.join(dir, 'st2-data'), logFile, 'st2');
    const got = new Promise((resolve) => m.on('diagnostic', resolve));
    m.start();
    const d = await Promise.race([got, sleep(30_000).then(() => { throw new Error('no diagnostic'); })]);
    assert(d.kind === 'abnormal-exit' && d.exitCode === 1, 'Bridge exits 1');
    assert(d.cause === 'port-conflict', 'classified as port conflict');
    assert(/EADDRINUSE/.test(fs.readFileSync(logFile, 'utf8')), 'EADDRINUSE visible in the log');
    const server = net.createServer();
    let wrapped = null;
    try { await listenWithDiagnostics(server, { port }); } catch (e) { wrapped = e.diagnostic; }
    assert(wrapped && wrapped.kind === 'port-conflict' && wrapped.code === 'PORT_IN_USE', 'wrapper diagnosis');
    assert(wrapped.recovery.join('\n').includes('ATS_PORT'), 'recovery mentions ATS_PORT');
  } finally { await new Promise((r) => blocker.close(r)); }
});

await scenario('ST-105-3', '重复启动：单实例锁拒绝第二个 Bridge 并点名 holder', async () => {
  const dataDir = path.join(dir, 'st3-data');
  const p1 = await freePort();
  const m1 = managedBridge(p1, dataDir, path.join(dir, 'st3a.log'), 'st3a');
  m1.start();
  assert(await waitHealthy(p1), 'bridge#1 boots');
  const p2 = await freePort();
  const m2 = managedBridge(p2, dataDir, path.join(dir, 'st3b.log'), 'st3b');
  const got = new Promise((resolve) => m2.on('diagnostic', resolve));
  m2.start();
  const d = await Promise.race([got, sleep(30_000).then(() => { throw new Error('no diagnostic'); })]);
  assert(d.kind === 'abnormal-exit' && d.cause === 'duplicate-start', 'duplicate-start diagnosis');
  const log = fs.readFileSync(path.join(dir, 'st3b.log'), 'utf8');
  assert(/BRIDGE_ALREADY_RUNNING/.test(log), 'lock error visible');
  assert(log.includes(String(m1.child.pid)), 'holder pid named');
  await m1.stop();
});

await scenario('ST-105-4', '异常退出：强杀真实 Bridge 产生 abnormal-exit 诊断', async () => {
  const port = await freePort();
  const logFile = path.join(dir, 'st4.log');
  const m = managedBridge(port, path.join(dir, 'st4-data'), logFile, 'st4');
  const got = new Promise((resolve) => m.on('diagnostic', resolve));
  m.start();
  assert(await waitHealthy(port), 'bridge boots');
  killTreePid(m.child.pid);
  const d = await Promise.race([got, sleep(15_000).then(() => { throw new Error('no diagnostic'); })]);
  assert(d.kind === 'abnormal-exit', 'abnormal-exit diagnosis');
  assert(/abnormal-exit/.test(fs.readFileSync(logFile, 'utf8')), 'diagnosis on disk');
});

/** One harness run of the desktop-shell analogue (see tests/ats105-reap-it). */
async function harness(mode, forceKill) {
  const tag = `${mode}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const readyFile = path.join(dir, `${tag}.json`);
  const parent = spawn(process.execPath, [
    path.join(PROBES, 'reap-parent.mjs'), mode, readyFile,
    path.join(PROBES, 'reap-child.mjs'), path.join(dir, `${tag}.log`)
  ], { cwd: ROOT, stdio: 'ignore', windowsHide: true });
  loose.push(parent);
  const deadline = Date.now() + 30_000;
  while (!fs.existsSync(readyFile) && alive(parent.pid)) {
    if (Date.now() > deadline) break;
    await sleep(50);
  }
  assert(fs.existsSync(readyFile), 'child ready');
  const { childPid, grandchildPid } = JSON.parse(fs.readFileSync(readyFile, 'utf8'));
  if (forceKill) {
    const r = spawnSync('taskkill', ['/PID', String(parent.pid), '/F'], { windowsHide: true });
    if (r.error) throw r.error;
  }
  await new Promise((resolve) => parent.once('exit', resolve));
  const reaped = await waitGone([childPid, grandchildPid], 15_000);
  if (!reaped) { killTreePid(childPid); await waitGone([childPid, grandchildPid], 10_000); }
  return reaped;
}

await scenario('ST-105-5', '主窗口正常退出：子进程树回收（stop 与裸 exit 两路）', async () => {
  assert(await harness('stop', false), 'stop() reaps the tree');
  assert(await harness('exit', false), 'bare parent exit reaps the tree (watchdog)');
});

await scenario('ST-105-6', '主窗口被强杀：子进程树仍回收（看门狗，运行时实测）', async () => {
  assert(await harness('hang', true), 'force-killed parent still reaps the tree');
});

await scenario('ST-105-7', 'Rust Job Object：exit 不跑析构/强杀两路回收 + 无 Job 负控', async () => {
  const r = spawnSync(process.execPath, [path.join(PROBES, 'probe-job-reap.mjs')], {
    encoding: 'utf8', cwd: ROOT, timeout: 300_000, windowsHide: true
  });
  process.stdout.write(r.stdout || '');
  assert(r.status === 0, `probe-job-reap exit ${r.status}: ${r.stderr}`);
});

for (const m of managers) { try { await m.stop(); } catch { /* best effort */ } }
for (const p of loose) { if (alive(p.pid)) { try { killTreePid(p.pid); } catch { /* gone */ } } }
fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

const passed = results.filter(([, ok]) => ok).length;
console.log(`\nST pass: ${passed} / ${results.length}`);
process.exit(passed === results.length ? 0 : 1);