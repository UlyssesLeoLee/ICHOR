#!/usr/bin/env node
/**
 * ATS-302 WDIO/Tauri Service 工具链探针（W2.4.2，只承诺探针，不承诺实施）。
 *
 * 判据（docs/39-DEV-WBS-2026-12-W2.md §W2.4.2）：
 *   1. package.json / node_modules 是否有 wdio 相关依赖（逐项实测）；
 *   2. npx wdio --version 是否可用（用 --no-install，绝不联网安装；缺失如实记录）；
 *   3. Tauri Service / tauri-driver / WebDriver driver 的可用性（逐项实测）；
 *   4. 失败时暴露具体配置/driver 错误而非静默回退——直接调用
 *      server/adapters/wdio.mjs 的 capabilities()/start()，验证缺工具链时
 *      给出带理由的不支持声明与显式错误码，而不是悄悄换成别的引擎。
 *
 * 工具链缺失 ⇒ 版本兼容与 driver 实测记「未验证 + 原因 + 复现步骤」，不声明通过。
 * 幂等：只读检查 + 内存断言，无临时文件。
 * 退出码：0 = 探针完整执行且「无静默回退」断言成立；1 = 意外行为（FAIL）。
 *
 * Usage: node tools/ats302-probes/probe-wdio.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createWdioAdapter, probeWebDriver } from '../../server/adapters/wdio.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const results = [];
function record(id, verdict, detail) {
  results.push({ id, verdict, detail });
  console.log(`\n[${verdict}] ${id}\n  ${detail.replace(/\n/g, '\n  ')}`);
}
const section = (t) => console.log(`\n=== ${t} ===`);

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', windowsHide: true, timeout: 60_000, ...opts });
  return {
    ok: !r.error && r.status === 0,
    status: r.status,
    error: r.error ? `${r.error.code}: ${r.error.message}` : '',
    stdout: (r.stdout || '').trim(),
    stderr: (r.stderr || '').trim(),
  };
}
const show = (label, r) => {
  console.log(`  ${label}: status=${r.status}${r.error ? ` error=${r.error}` : ''}`);
  if (r.stdout) console.log(`    stdout: ${r.stdout.split('\n')[0]}`);
  if (r.stderr) console.log(`    stderr: ${r.stderr.split('\n').slice(0, 3).join(' | ')}`);
};

console.log('=== ATS-302 WDIO/Tauri Service toolchain probe (W2.4.2) ===');
console.log(`repo root : ${ROOT}`);
console.log(`node      : ${process.version}`);
console.log(`platform  : ${process.platform} ${process.arch}`);

// ---- 1. package.json / node_modules 依赖 -------------------------------------
section('1. wdio-related dependencies in package.json / node_modules');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const depSections = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];
const wdioish = /wdio|webdriver|tauri/i;
const found = [];
for (const s of depSections) {
  const deps = pkg[s] || {};
  const keys = Object.keys(deps);
  console.log(`  package.json ${s}: ${keys.length ? keys.join(', ') : '(absent or empty)'}`);
  for (const k of keys) if (wdioish.test(k)) found.push(`${s}:${k}@${deps[k]}`);
}
const nmExists = fs.existsSync(path.join(ROOT, 'node_modules'));
console.log(`  node_modules present : ${nmExists}`);
const cliCandidates = ['node_modules/@wdio/cli/bin/wdio.js', 'node_modules/wdio/bin/wdio.js'];
const cliFound = cliCandidates.filter((rel) => fs.existsSync(path.join(ROOT, rel)));
console.log(`  adapter CLI candidates present : ${cliFound.length ? cliFound.join(', ') : '(none)'}`);
const tauriServicePkg = ['node_modules/wdio-tauri-service/package.json', 'node_modules/@wdio/tauri-service/package.json']
  .filter((rel) => fs.existsSync(path.join(ROOT, rel)));
console.log(`  tauri service package present  : ${tauriServicePkg.length ? tauriServicePkg.join(', ') : '(none)'}`);
record('1-deps', found.length || cliFound.length ? 'PASS' : 'UNVERIFIED',
  found.length || cliFound.length
    ? `发现 wdio 相关依赖：${[...found, ...cliFound].join(', ')}`
    : 'package.json 无任何 dependencies/devDependencies 段，node_modules ' +
      (nmExists ? '存在但无 @wdio/cli' : '不存在（本 worktree 未执行 npm ci）') +
      '。仓库自身不携带 WDIO 工具链；ATS-301 的实测是在被测项目内安装 @wdio/cli 后做的（见 server/adapters/wdio.mjs 头注）。');

// ---- 2. npx wdio --version ----------------------------------------------------
section('2. npx wdio --version (--no-install: never fetch from the registry)');
const npx = run('npx', ['--no-install', 'wdio', '--version'], { shell: true });
show('npx --no-install wdio --version', npx);
const whereWdio = run('where', ['wdio']);
show('where wdio (global)', whereWdio);
if (npx.ok) {
  record('2-wdio-cli', 'PASS', `本机 wdio CLI 可用：${npx.stdout}`);
} else {
  record('2-wdio-cli', 'UNVERIFIED',
    `wdio CLI 不可用（npx status=${npx.status}, stderr 首行：${(npx.stderr || npx.error).split('\n')[0]}）。` +
    '原因：本 worktree 无 node_modules，全局亦无 wdio；探针不联网安装。' +
    '复现步骤：1) npm ci；2) 在一个夹具项目内 npm i -D @wdio/cli @wdio/local-runner @wdio/mocha-framework @wdio/json-reporter；' +
    '3) npx wdio --version 记录版本；4) 用 tools/ats301-probes/wdio-ground-truth.mjs 的方式跑一次真实 local-runner，核对 ResultSet 形状。');
}

// ---- 3. Tauri Service / tauri-driver / WebDriver driver -----------------------
section('3. Tauri service, tauri-driver and WebDriver driver availability');
const cargo = run('cargo', ['--version'], { shell: process.platform === 'win32' });
show('cargo --version', cargo);
const whereTauriDriver = run('where', ['tauri-driver']);
show('where tauri-driver', whereTauriDriver);
const driver = probeWebDriver(ROOT);
console.log(`  probeWebDriver(repoRoot) : ${JSON.stringify(driver)}`);
console.log(`  CHROMEDRIVER_PATH env    : ${process.env.CHROMEDRIVER_PATH || '(unset)'}`);
const tauriChainOk = cargo.ok && whereTauriDriver.ok && tauriServicePkg.length > 0;
if (tauriChainOk) {
  record('3-tauri-driver', 'PASS', 'cargo、tauri-driver 与 wdio tauri service 包均在位。');
} else {
  const missing = [
    !cargo.ok ? 'cargo 不可用' : null,
    cargo.ok && !whereTauriDriver.ok ? 'tauri-driver 未安装（cargo install tauri-driver --locked 可装，探针不安装）' : null,
    !tauriServicePkg.length ? 'wdio-tauri-service 包不在 node_modules' : null,
  ].filter(Boolean).join('；');
  record('3-tauri-driver', 'UNVERIFIED',
    `Tauri Service 工具链不完整：${missing}。版本兼容与 driver 实测无法进行。` +
    '复现步骤：1) 确认 cargo --version；2) cargo install tauri-driver --locked；' +
    '3) 在夹具项目 npm i -D wdio-tauri-service（并核对与 @wdio/cli 主版本的兼容矩阵）；' +
    '4) 构建 Tauri 应用后以 tauri-driver 起 WebDriver 会话，跑一条最小 spec；' +
    '5) 失败时记录具体配置/driver 错误原文，不得静默回退到浏览器引擎。');
}
record('3-webdriver-binary', driver.found ? 'PASS' : 'UNVERIFIED',
  driver.found
    ? `找到 WebDriver 二进制：${driver.kind} @ ${driver.path}（来源 ${driver.source}）`
    : '未找到 chromedriver（已查 CHROMEDRIVER_PATH、项目 node_modules/.bin、WDIO 缓存目录）。' +
      '原因：本 worktree 无 node_modules 且无驱动缓存。复现步骤：npm i -D chromedriver 后重跑本探针，或设置 CHROMEDRIVER_PATH 指向已有驱动。');

// ---- 4. 无静默回退：适配器缺工具链时的实际行为 --------------------------------
section('4. adapter behaviour without the toolchain (no silent fallback)');
const adapter = createWdioAdapter();
const caps = adapter.capabilities({ root: ROOT });
const unsupported = caps.filter((c) => !c.supported);
const withReason = unsupported.filter((c) => typeof c.reason === 'string' && c.reason.length > 0);
console.log(`  capabilities: ${caps.length} total, ${unsupported.length} unsupported, ${withReason.length} with a reason`);
for (const c of caps) console.log(`    ${c.supported ? 'supported  ' : 'unsupported'} ${c.name}${c.supported ? '' : ` -- ${c.reason}`}`);
let startError = null;
let startHandle = null;
// outputDir 用隔离临时目录：即使本机装有 CLI，start() 生成的 wdio.conf.js
// 也不会落进仓库树；探针结束后自清理。
const startTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ats302-start-'));
try {
  startHandle = adapter.start({ project: { id: 'probe', root: ROOT }, run: { id: 'probe' }, file: null, outputDir: startTmp, env: {} });
} catch (e) { startError = e; }
finally {
  if (startHandle) { try { adapter.stop(startHandle); } catch { /* already gone */ } }
  fs.rmSync(startTmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
}
console.log(`  start() threw : ${startError ? startError.message : '(did not throw!)'}`);
const noCli = cliFound.length === 0;
if (noCli) {
  const allRefused = unsupported.length === caps.length && withReason.length === unsupported.length;
  const explicitStart = startError && /WDIO_NOT_INSTALLED_RUN_NPM_INSTALL_IN_PROJECT/.test(startError.message);
  if (allRefused && explicitStart) {
    record('4-no-silent-fallback', 'PASS',
      '缺 WDIO CLI 时：capabilities() 把全部能力报为不支持且逐条带理由（不假装能跑）；' +
      `start() 显式抛 ${startError.message}（不静默回退到 Playwright 或浏览器）。` +
      '「失败时暴露具体配置/driver 错误而非静默回退」在适配器层面成立。');
  } else {
    record('4-no-silent-fallback', 'FAIL',
      `适配器行为与预期不符：allRefused=${allRefused}, explicitStart=${Boolean(explicitStart)}, startError=${startError?.message}`);
  }
} else {
  record('4-no-silent-fallback', 'UNVERIFIED',
    '本机存在 WDIO CLI，缺工具链路径未被触发；需在无 node_modules 的干净环境重跑本探针以验证拒绝路径。');
}

// ---- 汇总 ---------------------------------------------------------------------
section('SUMMARY');
for (const r of results) console.log(`  ${r.verdict.padEnd(10)} ${r.id}`);
const failed = results.filter((r) => r.verdict === 'FAIL');
console.log(`\nRESULT: ${failed.length ? 'FAIL' : 'OK'} -- 探针完整执行；UNVERIFIED 项为诚实结论（原因+复现步骤见上），不代表通过。`);
process.exitCode = failed.length ? 1 : 0;