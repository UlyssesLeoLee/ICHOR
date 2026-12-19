#!/usr/bin/env node
/**
 * ATS-605 移动端环境矩阵探针（W2.4.3，只承诺探针，不承诺实施）。
 *
 * 判据（docs/39-DEV-WBS-2026-12-W2.md §W2.4.3）：
 *   Android SDK/AVD/ADB、iOS/macOS/Xcode、远端设备农场逐项实测，
 *   或明确「未验证 + 原因 + 复现步骤」。能力矩阵格式参照
 *   docs/25-MOBILE-APP-TESTING.md §7。无 iOS 环境不得声明通过。
 *
 * 本探针只做只读环境检查（命令存在性、目录存在性、环境变量），
 * 不安装任何东西、不启动模拟器、不写仓库树。幂等，可重复运行。
 * 退出码：0 = 矩阵完整产出（UNVERIFIED 是诚实结论，不是脚本失败）；
 *          1 = 探针自身执行出错。
 *
 * Usage: node tools/ats605-probes/probe-environment.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const rows = [];
function record(id, verdict, detail) {
  rows.push({ id, verdict, detail });
  console.log(`\n[${verdict}] ${id}\n  ${detail.replace(/\n/g, '\n  ')}`);
}
const section = (t) => console.log(`\n=== ${t} ===`);

function where(cmd) {
  const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  return !r.error && r.status === 0 ? (r.stdout || '').trim().split('\n')[0] : null;
}
function tryRun(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout: 20_000, shell: false });
  return { ok: !r.error && r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim(), error: r.error?.code || '' };
}

console.log('=== ATS-605 mobile environment matrix probe (W2.4.3) ===');
console.log(`repo root : ${ROOT}`);
console.log(`node      : ${process.version}`);
console.log(`platform  : ${process.platform} ${process.arch} (${os.type()} ${os.release()})`);

// ---- 1. Android SDK / ADB / AVD ----------------------------------------------
section('1. Android SDK / ADB / AVD');
const androidHome = process.env.ANDROID_HOME || '';
const androidSdkRoot = process.env.ANDROID_SDK_ROOT || '';
console.log(`  ANDROID_HOME     : ${androidHome || '(unset)'}`);
console.log(`  ANDROID_SDK_ROOT : ${androidSdkRoot || '(unset)'}`);
const adbPath = where('adb');
const emulatorPath = where('emulator');
const avdmanagerPath = where('avdmanager');
const sdkmanagerPath = where('sdkmanager');
console.log(`  adb on PATH        : ${adbPath || '(not found)'}`);
console.log(`  emulator on PATH   : ${emulatorPath || '(not found)'}`);
console.log(`  avdmanager on PATH : ${avdmanagerPath || '(not found)'}`);
console.log(`  sdkmanager on PATH : ${sdkmanagerPath || '(not found)'}`);

// 候选 SDK 目录（环境变量之外常见的安装位置）。
const candidates = [
  androidHome, androidSdkRoot,
  process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk') : '',
  path.join(os.homedir(), 'AppData', 'Local', 'Android', 'Sdk'),
  'C:/Android/Sdk', 'D:/Android/Sdk', 'C:/Android', 'D:/Android',
].filter(Boolean);
const sdkDirs = [...new Set(candidates)].filter((d) => { try { return fs.existsSync(path.join(d, 'platform-tools')); } catch { return false; } });
console.log(`  candidate SDK dirs with platform-tools : ${sdkDirs.length ? sdkDirs.join(', ') : '(none)'}`);

// 若环境变量或候选目录里有 adb，即使不在 PATH 也实测一次。
const adbExe = adbPath || (sdkDirs.length ? path.join(sdkDirs[0], 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb') : null);
let adbDevices = null;
if (adbExe) {
  const ver = tryRun(adbExe, ['version']);
  console.log(`  adb version : ${ver.out.split('\n').slice(0, 2).join(' | ')}`);
  adbDevices = tryRun(adbExe, ['devices', '-l']);
  console.log(`  adb devices -l :\n${adbDevices.out}`);
}
// AVD：~/.android/avd 下的 *.avd 目录；emulator 可用时再跑 -list-avds。
const avdDir = path.join(os.homedir(), '.android', 'avd');
let avds = [];
try { avds = fs.readdirSync(avdDir).filter((n) => n.endsWith('.avd')); } catch { /* no dir */ }
console.log(`  ~/.android/avd entries : ${avds.length ? avds.join(', ') : '(none / dir absent)'}`);
const emulatorExe = emulatorPath || (sdkDirs.length ? path.join(sdkDirs[0], 'emulator', process.platform === 'win32' ? 'emulator.exe' : 'emulator') : null);
if (emulatorExe && fs.existsSync(emulatorExe)) {
  const list = tryRun(emulatorExe, ['-list-avds']);
  console.log(`  emulator -list-avds : ${list.out || '(empty)'}`);
  if (list.ok && list.out) avds = [...new Set([...avds, ...list.out.split('\n').map((s) => s.trim()).filter(Boolean)])];
}
const connected = adbDevices?.ok ? adbDevices.out.split('\n').slice(1).filter((l) => /\bdevice\b/.test(l)) : [];
const androidOk = Boolean(adbExe) && avds.length > 0;
if (androidOk) {
  record('1-android', 'PASS',
    `ADB 可用（${adbExe}），AVD：${avds.join(', ')}；当前已连接设备 ${connected.length} 台。` +
    '注意：本探针只证明环境在位，不证明 Runner 能跑通——那需要 ATS-603 的 IT 重跑。');
} else {
  const missing = [
    !adbExe ? 'adb 不在 PATH 且候选 SDK 目录均无 platform-tools' : null,
    !emulatorExe ? 'emulator 不可用' : null,
    !avds.length ? '无 AVD（~/.android/avd 为空或不存在）' : null,
    !androidHome && !androidSdkRoot ? 'ANDROID_HOME/ANDROID_SDK_ROOT 均未设置' : null,
  ].filter(Boolean).join('；');
  record('1-android', 'UNVERIFIED',
    `Android 模拟器/真机执行环境缺失：${missing}。` +
    '历史证据 docs/evidence/ATS-603/00-provenance.log 的实测来自另一台机器（SDK 在 C:\\Users\\seiko\\... 下），不构成本机能力。' +
    '复现步骤：1) 安装 Android SDK 并设置 ANDROID_HOME；2) sdkmanager 安装 platform-tools 与 emulator；' +
    '3) avdmanager create avd -n Pixel_6_API_35 -k "system-images;android-35;google_apis;x86_64"；' +
    '4) emulator -avd Pixel_6_API_35 启动后 adb devices 确认 device 状态；5) 重跑本探针与 ATS-603 的 IT。');
}

// ---- 2. iOS / macOS / Xcode ----------------------------------------------------
section('2. iOS / macOS / Xcode');
const xcrunPath = where('xcrun');
const simctlPath = where('simctl');
console.log(`  xcrun on PATH  : ${xcrunPath || '(not found)'}`);
console.log(`  simctl on PATH : ${simctlPath || '(not found)'}`);
console.log(`  process.platform = ${process.platform}（iOS 工具链只存在于 macOS）`);
if (process.platform === 'darwin' && xcrunPath) {
  const sims = tryRun('xcrun', ['simctl', 'list', 'devices', 'available']);
  console.log(`  xcrun simctl list devices available :\n${sims.out}`);
  record('2-ios', sims.ok ? 'PASS' : 'UNVERIFIED',
    sims.ok ? 'macOS + Xcode 命令行工具在位，模拟器清单见上（本探针不启动模拟器）。'
      : `xcrun 存在但 simctl 失败：${sims.out.slice(0, 300)}。复现步骤：安装完整 Xcode 并 xcode-select 切换后重试。`);
} else {
  record('2-ios', 'UNVERIFIED',
    `本机为 ${process.platform}，无 macOS/Xcode/模拟器/真机，iOS 一律未验证（docs/25 §7 的口径）。` +
    '复现步骤：1) 在 macOS 主机安装 Xcode 与命令行工具；2) xcrun simctl list devices available 确认可用模拟器；' +
    '3) 按 docs/25 §8.4 的四条硬前提准备真机路径（Apple team ID 签名、devicectl 安装 runner、CoreDevice 隧道、端口可达）；' +
    '4) 在该主机重跑本探针。在此之前任何 iOS「通过」声明都不成立。');
}

// ---- 3. 远端设备农场 -----------------------------------------------------------
section('3. remote device farm configuration');
const cpKeys = Object.keys(process.env).filter((k) => k.startsWith('ATS_CP_'));
console.log(`  ATS_CP_* env vars : ${cpKeys.length ? cpKeys.map((k) => `${k}=${process.env[k]}`).join(', ') : '(none)'}`);
const envFiles = ['.env', '.env.local', 'farm.config.json', 'device-farm.json'].filter((f) => fs.existsSync(path.join(ROOT, f)));
console.log(`  farm config files in repo root : ${envFiles.length ? envFiles.join(', ') : '(none)'}`);
const contractExists = fs.existsSync(path.join(ROOT, 'server', 'adapters', 'mobile-target.mjs'));
console.log(`  remote-farm contract layer (ATS-601) present : ${contractExists}`);
record('3-remote-farm', 'UNVERIFIED',
  '无远端设备农场配置：ATS_CP_* 环境变量未设置、仓库根无农场配置文件；' +
  `契约层（server/adapters/mobile-target.mjs 的 remote-farm kind 与租约规则）${contractExists ? '存在' : '缺失'}，` +
  '但 ATS-502 远程执行面未部署，没有任何农场端点或已登记会话可实测。' +
  '复现步骤：1) 部署 ATS-502 远程 Runner/控制面并配置 ATS_CP_HOST/ATS_CP_PORT 与 TLS；' +
  '2) 登记一个 remote-farm 目标与会话（含租约到期时间）；3) 重跑本探针并执行一次租约内/过期会话的拒绝路径测试。');

// ---- 4. 附加：Maestro CLI（ATS-606 参照物，非判据） ----------------------------
section('4. extra: Maestro CLI presence (reference only, not a criterion)');
const maestroPath = where('maestro');
const maestroDir = 'D:/AI-Tools/Maestro';
console.log(`  maestro on PATH : ${maestroPath || '(not found)'}`);
console.log(`  ${maestroDir} exists : ${fs.existsSync(maestroDir)}`);

// ---- 能力矩阵（docs/25 §7 格式） ----------------------------------------------
section('CAPABILITY MATRIX (docs/25-MOBILE-APP-TESTING.md §7 format)');
const verdictOf = (id) => rows.find((r) => r.id === id)?.verdict ?? 'UNVERIFIED';
const matrix = [
  ['Android 模拟器', adbExe && avds.length ? '是（SDK/AVD 在位）' : '否（缺 SDK/ADB/AVD）', verdictOf('1-android') === 'PASS' ? '环境在位；执行能力仍需 ATS-603 IT 重跑证明' : '未验证：缺 SDK/ADB/AVD；原因与复现步骤见 [1-android]'],
  ['Android 真机', connected.length ? `是（${connected.length} 台已连接）` : '否（无 ADB 连接）', connected.length ? '已连接设备见 adb devices 输出；执行能力未实测' : '未验证：无 ADB 连接；复现步骤见 [1-android]'],
  ['iOS 模拟器/真机', '否（本机 win32，无 macOS/Xcode）', '未验证：缺 macOS/Xcode；复现步骤见 [2-ios]；不得声明通过'],
  ['远端设备农场', '否（无配置、ATS-502 未部署）', '未验证：无农场配置；复现步骤见 [3-remote-farm]'],
];
console.log('| 目标 | 本机可测？ | 声明 |');
console.log('|---|---|---|');
for (const [a, b, c] of matrix) console.log(`| ${a} | ${b} | ${c} |`);

section('SUMMARY');
for (const r of rows) console.log(`  ${r.verdict.padEnd(10)} ${r.id}`);
console.log('\nRESULT: OK -- 矩阵完整产出；全部环境项为 UNVERIFIED 时不声明任何通过（NFR-013）。');