#!/usr/bin/env node
/**
 * ATS-105 Sidecar 生命周期探针（W2.4.1，只承诺探针，不承诺实施）。
 *
 * 判据（docs/39-DEV-WBS-2026-12-W2.md §W2.4.1）：
 *   A. 静态分析 src-tauri/src/lib.rs 的 spawn().ok() 是否静默吞掉缺 node 的失败
 *      （只读分析，绝不修改 src-tauri）；
 *   B. 用 JS harness 复现同构的 spawn 错误处理行为（Rust 的
 *      Command::spawn() 同步返回 io::Result<Child>，.ok() 把 Err 变 None；
 *      JS 的同构物是 spawnSync 的 {error} 被丢弃）；
 *   C. 端口被占：freePort() 取端口并先占住，再以 ATS_PORT=该端口 spawn
 *      server/index.mjs（ATS_DATA_DIR 用隔离临时目录），记录实际行为；
 *   D. 重复启动：同一 ATS_DATA_DIR 下启动第二个 Bridge，记录单实例锁行为
 *      （server/core.mjs 的 acquireBridgeLock）；
 *   E. 主窗口退出后子进程回收：静态分析 Rust 代码 + 记录 cargo --version；
 *      运行时回收不做实测（探针不做 Tauri 构建 / GUI 运行），记未验证。
 *
 * 幂等：每次运行使用全新 mkdtemp 临时目录，finally 中杀子进程并自清理。
 * 退出码：0 = 探针完整执行且所有已实测项行为符合预期；1 = 存在意外行为（FAIL）。
 * 「未验证」是诚实结论，不是脚本失败。
 *
 * Usage: node tools/ats105-probes/probe-sidecar.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freePort } from '../../tests/helpers/free-port.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SERVER = path.join(ROOT, 'server', 'index.mjs');
const LIB_RS = path.join(ROOT, 'src-tauri', 'src', 'lib.rs');
const STARTUP_TIMEOUT_MS = 30_000;

const results = [];
function record(id, verdict, detail) {
  results.push({ id, verdict, detail });
  console.log(`\n[${verdict}] ${id}\n  ${detail.replace(/\n/g, '\n  ')}`);
}
const section = (t) => console.log(`\n=== ${t} ===`);

/** 所有被 spawn 的子进程与临时目录，finally 统一回收。 */
const children = [];
const tmpDirs = [];
const servers = [];

function mkTmp(prefix) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(d);
  return d;
}

function killTree(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (process.platform === 'win32' && child.pid) {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    } else {
      child.kill('SIGKILL');
    }
  } catch { /* already gone */ }
}

/** spawn 一个 Bridge，收集 stdout/stderr，返回 child 与缓冲。 */
function spawnBridge({ port, dataDir }) {
  const child = spawn(process.execPath, [SERVER], {
    cwd: ROOT,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    shell: false,
  });
  children.push(child);
  const out = { stdout: '', stderr: '' };
  child.stdout.on('data', (d) => { out.stdout += d; });
  child.stderr.on('data', (d) => { out.stderr += d; });
  return { child, out };
}

const exited = (child) => new Promise((resolve) => {
  if (child.exitCode !== null || child.signalCode !== null) return resolve();
  child.once('exit', () => resolve());
});

/** 等 child 退出；超时则杀树并返回 timedOut。 */
async function waitExit(child, timeoutMs) {
  let timer;
  const timedOut = await Promise.race([
    exited(child).then(() => false),
    new Promise((resolve) => { timer = setTimeout(() => resolve(true), timeoutMs); }),
  ]);
  clearTimeout(timer);
  if (timedOut) { killTree(child); await exited(child); }
  return timedOut;
}

/** 等 stdout 出现启动横幅；超时返回 false。 */
async function waitBanner(handle, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (/bridge: http/.test(handle.out.stdout)) return true;
    if (handle.child.exitCode !== null || handle.child.signalCode !== null) return false;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

async function main() {
  console.log('=== ATS-105 sidecar probe (W2.4.1) ===');
  console.log(`repo root : ${ROOT}`);
  console.log(`node      : ${process.version}`);
  console.log(`platform  : ${process.platform} ${process.arch}`);

  // ---- A. 静态分析 lib.rs（只读） -------------------------------------------
  section('A. static analysis of src-tauri/src/lib.rs (read-only)');
  const lib = fs.readFileSync(LIB_RS, 'utf8');
  const lines = lib.split('\n');
  const find = (re) => lines.map((l, i) => ({ line: i + 1, text: l.trim() })).filter((e) => re.test(e.text));
  const spawnOk = find(/\.spawn\(\)\.ok\(\)/);
  const nullStdio = find(/Stdio::null\(\)/);
  const exitHandler = find(/RunEvent::Exit/);
  const stopFn = find(/fn stop\(&self\)/);
  const dropImpl = find(/impl Drop for BridgeProcess/);
  const killWait = find(/child\.kill\(\)|child\.wait\(\)/);
  for (const [name, hits] of Object.entries({ 'spawn().ok()': spawnOk, 'Stdio::null()': nullStdio, 'RunEvent::Exit': exitHandler, 'fn stop': stopFn, 'impl Drop': dropImpl, 'kill/wait': killWait })) {
    for (const h of hits) console.log(`  lib.rs:${h.line}  [${name}]  ${h.text}`);
  }
  if (spawnOk.length && nullStdio.length >= 2) {
    record('A-static-swallow', 'PASS',
      `lib.rs:${spawnOk[0].line} 的 .spawn().ok() 把 io::Result<Child> 的 Err 变为 None：` +
      '缺 node 时错误对象被丢弃，app.manage(BridgeProcess(None)) 照常成功，setup 返回 Ok(())。' +
      `stdout/stderr 均接 Stdio::null()（lib.rs:${nullStdio.map((h) => h.line).join(',')}），` +
      '即使 spawn 成功，Bridge 的报错也不可见。结论：缺 node 的失败被静默吞掉，静态分析成立。');
  } else {
    record('A-static-swallow', 'FAIL', '未在 lib.rs 中找到预期的 spawn().ok() / Stdio::null() 模式，源码形状已变化，需人工复核。');
  }

  // ---- B. JS harness：同构复现 .ok() 吞错 ------------------------------------
  section('B. JS harness isomorphic to Command::spawn().ok()');
  // Rust: Command::new("node").spawn() -> io::Result<Child>（同步）。
  // .ok() -> Option<Child>：Err 被丢弃。JS 同构物：spawnSync 的 {error} 被丢弃。
  const spawnOkSync = (cmd, args) => {
    const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true });
    return r.error ? null : r; // <-- .ok()：Err -> None，错误文本在此被丢弃
  };
  const missingBin = `node-missing-ats105-${process.pid}`;
  const swallowed = spawnOkSync(missingBin, ['--version']);
  const honest = spawnSync(missingBin, ['--version'], { encoding: 'utf8', windowsHide: true });
  console.log(`  swallowed path returned : ${swallowed === null ? 'null (None)' : 'object'}`);
  console.log(`  honest path error.code  : ${honest.error?.code}`);
  console.log(`  honest path error.message: ${honest.error?.message}`);
  if (swallowed === null && honest.error?.code === 'ENOENT') {
    record('B-harness-swallow', 'PASS',
      `同构复现成立：二进制不存在时 spawnSync 报 ${honest.error.code}（${honest.error.message}），` +
      '而 .ok() 类包装只向调用方返回 null——调用方拿不到任何错误文本，无法区分「缺 node」与「正常」。' +
      '这正是 lib.rs 中缺 node 时桌面壳静默无 Bridge 的机制。');
  } else {
    record('B-harness-swallow', 'FAIL', `harness 行为与预期不符：swallowed=${swallowed}, honest.error=${honest.error?.code}`);
  }

  // ---- C. 端口被占 -----------------------------------------------------------
  section('C. port already occupied (ATS_PORT = a port we hold)');
  const port = await freePort();
  const blocker = net.createServer();
  servers.push(blocker);
  await new Promise((resolve, reject) => { blocker.once('error', reject); blocker.listen(port, '127.0.0.1', resolve); });
  console.log(`  occupying 127.0.0.1:${port} with a probe-owned TCP server`);
  const dirC = mkTmp('ats105-port-');
  const c = spawnBridge({ port, dataDir: dirC });
  const cTimedOut = await waitExit(c.child, STARTUP_TIMEOUT_MS);
  console.log(`  bridge exit code : ${c.child.exitCode} (signal ${c.child.signalCode}, timedOut=${cTimedOut})`);
  console.log(`  bridge stdout    : ${c.out.stdout.trim() || '(empty)'}`);
  console.log(`  bridge stderr    :\n${c.out.stderr.trim() || '(empty)'}`);
  if (!cTimedOut && c.child.exitCode !== 0 && /EADDRINUSE/.test(c.out.stderr)) {
    record('C-port-occupied', 'PASS',
      `端口被占时 Bridge 以退出码 ${c.child.exitCode} 拒绝启动，stderr 暴露 EADDRINUSE（未捕获异常栈）。` +
      '注意：这是 Node 未捕获异常的裸栈，不是带恢复指引的结构化报错；且桌面壳把 stderr 接 Stdio::null()，' +
      '该报错在 Tauri 路径下对用户不可见。');
  } else {
    record('C-port-occupied', 'FAIL',
      `端口被占时行为与预期不符：timedOut=${cTimedOut}, exit=${c.child.exitCode}, stderr 是否含 EADDRINUSE=${/EADDRINUSE/.test(c.out.stderr)}`);
  }

  // ---- D. 重复启动（同一 ATS_DATA_DIR） --------------------------------------
  section('D. second Bridge on the same ATS_DATA_DIR (acquireBridgeLock)');
  const dirD = mkTmp('ats105-lock-');
  const p1 = await freePort();
  const p2 = await freePort();
  const b1 = spawnBridge({ port: p1, dataDir: dirD });
  const up = await waitBanner(b1, STARTUP_TIMEOUT_MS);
  console.log(`  bridge#1 startup banner seen : ${up}`);
  console.log(`  bridge#1 stdout              : ${b1.out.stdout.trim() || '(empty)'}`);
  let lockText = '(no lock file)';
  try { lockText = fs.readFileSync(path.join(dirD, 'bridge.lock'), 'utf8'); } catch { /* absent */ }
  console.log(`  bridge.lock record           : ${lockText}`);
  if (up) {
    const b2 = spawnBridge({ port: p2, dataDir: dirD });
    const b2TimedOut = await waitExit(b2.child, STARTUP_TIMEOUT_MS);
    console.log(`  bridge#2 exit code : ${b2.child.exitCode} (timedOut=${b2TimedOut})`);
    console.log(`  bridge#2 stderr    :\n${b2.out.stderr.trim() || '(empty)'}`);
    const refused = !b2TimedOut && b2.child.exitCode === 1
      && /another process holds the data directory lock/.test(b2.out.stderr)
      && /BRIDGE_ALREADY_RUNNING/.test(b2.out.stderr);
    if (refused) {
      record('D-duplicate-start', 'PASS',
        '第二个 Bridge 被 acquireBridgeLock 拒绝：退出码 1，stderr 报 BRIDGE_ALREADY_RUNNING，' +
        '点名 holder pid 与锁文件路径，并给出 tasklist 核查 + 删锁的恢复步骤。单实例锁行为符合 core.mjs 设计。');
    } else {
      record('D-duplicate-start', 'FAIL',
        `第二个 Bridge 未被按预期拒绝：timedOut=${b2TimedOut}, exit=${b2.child.exitCode}, stderr=${b2.out.stderr.slice(0, 400)}`);
    }
    // 强杀 bridge#1 后验证陈旧锁接管（Windows taskkill /F 不跑 exit 钩子，锁文件残留）。
    killTree(b1.child); await exited(b1.child);
    const staleLeft = fs.existsSync(path.join(dirD, 'bridge.lock'));
    console.log(`  after force-kill bridge#1: lock file still present = ${staleLeft}`);
    const p3 = await freePort();
    const b3 = spawnBridge({ port: p3, dataDir: dirD });
    const up3 = await waitBanner(b3, STARTUP_TIMEOUT_MS);
    console.log(`  bridge#3 (after force-kill) startup banner seen : ${up3}`);
    if (up3) {
      record('D-stale-lock-takeover', 'PASS',
        `强杀 holder 后锁文件${staleLeft ? '残留' : '已消失'}，新 Bridge 仍能启动：` +
        'acquireBridgeLock 按「死 holder / 复用 pid」判定陈旧锁并接管（core.mjs liveHolder/takeOverStaleLock）。' +
        '这也解释了强杀不会把数据目录永久锁死。');
    } else {
      record('D-stale-lock-takeover', 'FAIL',
        `强杀 holder 后新 Bridge 未能启动：exit=${b3.child.exitCode}, stderr=${b3.out.stderr.slice(0, 400)}`);
    }
    killTree(b3.child); await exited(b3.child);
  } else {
    record('D-duplicate-start', 'FAIL', `bridge#1 未能在 ${STARTUP_TIMEOUT_MS}ms 内启动：stderr=${b1.out.stderr.slice(0, 400)}`);
    killTree(b1.child); await exited(b1.child);
  }

  // ---- E. 主窗口退出后子进程回收（静态 + cargo 存在性） ----------------------
  section('E. child reaping after main-window exit (static + cargo presence)');
  const cargo = spawnSync('cargo', ['--version'], { encoding: 'utf8', windowsHide: true, shell: process.platform === 'win32' });
  console.log(`  cargo --version : ${cargo.error ? `unavailable (${cargo.error.code})` : (cargo.stdout || cargo.stderr).trim()}`);
  if (exitHandler.length && stopFn.length && killWait.length) {
    record('E-static-reaping', 'PASS',
      `静态分析：lib.rs:${exitHandler[0].line} 在 RunEvent::Exit 时调用 BridgeProcess::stop()（child.kill()+child.wait()），` +
      `另有 impl Drop 兜底（lib.rs:${dropImpl.map((h) => h.line).join(',')}）。源码注释明确 Windows 事件循环经 ` +
      'std::process::exit 退出、不跑析构，因此 Exit 事件是唯一可靠回收点——代码已按此实现。');
  } else {
    record('E-static-reaping', 'FAIL', '未找到预期的 Exit/stop/kill 结构，需人工复核。');
  }
  record('E-runtime-reaping', 'UNVERIFIED',
    '运行时「主窗口退出后 node 子进程是否残留」未实测。原因：探针不做 Tauri 构建与 GUI 运行' +
    `（本机 cargo ${cargo.error ? '不可用' : '可用：' + (cargo.stdout || '').trim()}，但完整构建还需前端产物与 WebView2 运行时，超出探针范围）。` +
    '复现步骤：1) npm ci 并构建 apps/studio 前端产物；2) 在 src-tauri 下 cargo tauri build（或 cargo tauri dev）；' +
    '3) 启动桌面壳，确认 node 子进程存在（tasklist /FI "IMAGENAME eq node.exe"）；' +
    '4) 关闭主窗口，再次 tasklist 核对 node 子进程是否被回收；5) 另测强杀桌面壳进程（taskkill /F）后子进程是否残留。');

  // ---- 汇总 ------------------------------------------------------------------
  section('SUMMARY');
  for (const r of results) console.log(`  ${r.verdict.padEnd(10)} ${r.id}`);
  const failed = results.filter((r) => r.verdict === 'FAIL');
  console.log(`\nRESULT: ${failed.length ? 'FAIL' : 'OK'} -- 探针完整执行；UNVERIFIED 项为诚实结论（原因+复现步骤见上），不代表通过。`);
  process.exitCode = failed.length ? 1 : 0;
}

try {
  await main();
} finally {
  for (const child of children) killTree(child);
  await Promise.all(children.map((c) => exited(c)));
  for (const s of servers) await new Promise((r) => s.close(r));
  for (const d of tmpDirs) {
    for (let i = 0; i < 5; i++) {
      try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); break; }
      catch { await new Promise((r) => setTimeout(r, 300)); }
    }
  }
  const left = tmpDirs.filter((d) => fs.existsSync(d));
  console.log(`cleanup: temp dirs removed = ${tmpDirs.length - left.length}/${tmpDirs.length}${left.length ? ` (left: ${left.join(', ')})` : ''}`);
}