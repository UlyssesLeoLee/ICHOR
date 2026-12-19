/**
 * ATS-605 -- the MOBILE CAPABILITY MATRIX and the ENVIRONMENT DEPENDENCY
 * DECLARATION.
 *
 * WHAT THIS MODULE IS
 * -------------------
 * The W2 probe (tools/ats605-probes/probe-environment.mjs, evidence in
 * docs/evidence/ATS-605/PROBE.md) measured that this machine has no Android
 * SDK/ADB/AVD, no iOS/macOS/Xcode and no remote farm. That conclusion was a
 * human-readable Markdown report. This module makes it MACHINE-READABLE:
 *
 *   * a DECLARATION per execution target: the capabilities it would offer
 *     and the environment dependencies it needs;
 *   * a MEASURED probe of those dependencies (read-only, never a guess);
 *   * an HONESTY validator: a target may only be `verified` when every
 *     required dependency was measured PRESENT. Claiming otherwise is a
 *     violation the validator names.
 *
 * WHAT `verified` MEANS HERE (and what it does NOT)
 * --------------------------------------------------
 * `verified` means the ENVIRONMENT DEPENDENCIES are in place, measured on
 * this machine. It does NOT mean a run can succeed -- execution capability
 * is proven by the ATS-603 IT, never by this module. Every matrix entry
 * therefore carries `executionProven: false`.
 *
 * A dependency that cannot be measured read-only (an Apple team ID signing
 * identity, a deployed remote runner) is `present: false` with the reason
 * "not measurable here" -- it is never assumed present. That is NFR-013:
 * an unverified item carries a REASON and REPRODUCTION STEPS, not just
 * "not executed".
 *
 * Design: docs/51-ATS605-CAPABILITY-MATRIX.md.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { MOBILE_CAPABILITIES, TARGET_KIND } from './mobile-target.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** The version of the matrix format this module writes. */
export const CAPABILITY_MATRIX_VERSION = 1;

/**
 * The five execution targets, a CLOSED set.
 *
 * The W2 probe merged iOS simulator and real device into one row; this
 * module splits them because their dependencies differ (the real device
 * adds the four hard preconditions of docs/25 §8.4). An honest declaration
 * must distinguish them.
 */
export const MOBILE_EXECUTION_TARGETS = Object.freeze([
  'android-emulator',
  'android-real',
  'ios-sim',
  'ios-real',
  'remote-farm',
]);

/** The ATS-601 target kind of each target; iOS has no contract implementation. */
export const TARGET_KIND_OF = Object.freeze({
  'android-emulator': TARGET_KIND.LOCAL_EMULATOR,
  'android-real': TARGET_KIND.LOCAL_DEVICE,
  'ios-sim': null,
  'ios-real': null,
  'remote-farm': TARGET_KIND.REMOTE_FARM,
});

/**
 * The ENVIRONMENT DEPENDENCY DECLARATION of every target.
 *
 * `measurable: false` marks a dependency that cannot be checked read-only
 * on this machine. Such a dependency is never reported present by the
 * probe; the matrix entry stays unverified until somebody measures it on a
 * machine that can.
 */
export const TARGET_DEPENDENCY_DECLARATIONS = Object.freeze({
  'android-emulator': Object.freeze([
    { id: 'android-sdk', description: 'Android SDK（ANDROID_HOME/ANDROID_SDK_ROOT 或候选目录含 platform-tools）', required: true, measurable: true },
    { id: 'adb', description: 'adb 可执行（PATH 或 SDK platform-tools 内）', required: true, measurable: true },
    { id: 'emulator-binary', description: 'emulator 可执行（PATH 或 SDK emulator 内）', required: true, measurable: true },
    { id: 'avd', description: '至少一个 AVD（~/.android/avd 或 emulator -list-avds）', required: true, measurable: true },
  ]),
  'android-real': Object.freeze([
    { id: 'android-sdk', description: 'Android SDK（ANDROID_HOME/ANDROID_SDK_ROOT 或候选目录含 platform-tools）', required: true, measurable: true },
    { id: 'adb', description: 'adb 可执行（PATH 或 SDK platform-tools 内）', required: true, measurable: true },
    { id: 'device-connected', description: 'adb devices 至少一台 state=device 的真机（模拟器不计入）', required: true, measurable: true },
  ]),
  'ios-sim': Object.freeze([
    { id: 'macos-host', description: 'macOS 宿主（iOS 工具链只存在于 macOS）', required: true, measurable: true },
    { id: 'xcode-clt', description: 'Xcode 命令行工具（xcrun 在 PATH）', required: true, measurable: true },
    { id: 'simctl-devices', description: 'xcrun simctl list devices available 成功且有可用模拟器', required: true, measurable: true },
  ]),
  'ios-real': Object.freeze([
    { id: 'macos-host', description: 'macOS 宿主', required: true, measurable: true },
    { id: 'xcode-clt', description: 'Xcode 命令行工具（xcrun 在 PATH）', required: true, measurable: true },
    { id: 'apple-signing', description: 'Apple team ID 签名构建 driver（docs/25 §8.4 硬前提一）', required: true, measurable: false },
    { id: 'devicectl-runner', description: 'runner 经 devicectl 安装到设备（硬前提二）', required: true, measurable: false },
    { id: 'coredevice-tunnel', description: '宿主侧 CoreDevice 隧道已连接、宿主到设备端口可达（硬前提三/四）', required: true, measurable: false },
  ]),
  'remote-farm': Object.freeze([
    { id: 'farm-config', description: '农场配置（ATS_CP_* 环境变量或仓库根农场配置文件）', required: true, measurable: true },
    { id: 'remote-runner-deployed', description: 'ATS-502 远程 Runner/控制面已部署且端点可达', required: true, measurable: false },
    { id: 'session-lease', description: '已登记的 remote-farm 目标与会话（含租约到期时间）', required: true, measurable: false },
  ]),
});

/**
 * The CAPABILITY DECLARATION of every target, in the ATS-601 vocabulary
 * (MOBILE_CAPABILITIES -- no second vocabulary is invented here).
 *
 * `declared: false` means the target does not offer the capability at all:
 *   * a real Android device is BORROWED, the platform never installs on it
 *     (TARGET_KIND_POLICY.platformMayInstall === false);
 *   * iOS has no runner on this platform (ATS-606 froze the boundary; the
 *     repository contains no iOS implementation).
 */
export const TARGET_CAPABILITY_DECLARATIONS = Object.freeze({
  'android-emulator': Object.freeze(MOBILE_CAPABILITIES.map((name) => ({ name, declared: true }))),
  'android-real': Object.freeze(MOBILE_CAPABILITIES.map((name) => ({
    name,
    declared: name !== 'app.install',
    ...(name === 'app.install' ? { reason: '平台不接管真机的安装与配对（docs/25 §3.1，local-device 只借用）' } : {}),
  }))),
  'ios-sim': Object.freeze(MOBILE_CAPABILITIES.map((name) => ({ name, declared: false, reason: '本平台无 iOS Runner（ATS-606 边界冻结，仓库内无 iOS 实现）' }))),
  'ios-real': Object.freeze(MOBILE_CAPABILITIES.map((name) => ({ name, declared: false, reason: '本平台无 iOS Runner；真机另有 docs/25 §8.4 四条硬前提' }))),
  'remote-farm': Object.freeze(MOBILE_CAPABILITIES.map((name) => ({ name, declared: true }))),
});

/**
 * The REPRODUCTION STEPS of every target: what an operator does on a
 * machine that CAN verify it. An unverified entry without these is not an
 * honest declaration (NFR-013).
 */
export const REPRODUCTION_STEPS = Object.freeze({
  'android-emulator': Object.freeze([
    '1) 安装 Android SDK 并设置 ANDROID_HOME',
    '2) sdkmanager 安装 platform-tools 与 emulator',
    '3) avdmanager create avd -n Pixel_6_API_35 -k "system-images;android-35;google_apis;x86_64"',
    '4) emulator -avd Pixel_6_API_35 启动后 adb devices 确认 device 状态',
    '5) 重跑本模块的 probeMobileEnvironment 与 ATS-603 的 IT',
  ]),
  'android-real': Object.freeze([
    '1) 安装 Android SDK 并设置 ANDROID_HOME（adb 在 PATH 或 platform-tools 内）',
    '2) 真机开启 USB 调试并连接，adb devices 确认 state=device（非 unauthorized/offline）',
    '3) 重跑本模块的 probeMobileEnvironment 与 ATS-603 的 IT',
  ]),
  'ios-sim': Object.freeze([
    '1) 在 macOS 主机安装 Xcode 与命令行工具',
    '2) xcrun simctl list devices available 确认可用模拟器',
    '3) 在该主机重跑本模块的 probeMobileEnvironment；在此之前任何 iOS「通过」声明都不成立（NFR-013）',
  ]),
  'ios-real': Object.freeze([
    '1) 在 macOS 主机安装 Xcode 与命令行工具',
    '2) 按 docs/25 §8.4 准备四条硬前提：Apple team ID 签名构建 driver、devicectl 安装 runner、CoreDevice 隧道、宿主到设备端口可达',
    '3) 在该主机重跑本模块的 probeMobileEnvironment 并实测签名/隧道；在此之前任何 iOS 真机「通过」声明都不成立',
  ]),
  'remote-farm': Object.freeze([
    '1) 部署 ATS-502 远程 Runner/控制面并配置 ATS_CP_HOST/ATS_CP_PORT 与 TLS',
    '2) 登记一个 remote-farm 目标与会话（含租约到期时间）',
    '3) 重跑本模块的 probeMobileEnvironment 并执行租约内/过期会话的拒绝路径测试',
  ]),
});

/* ------------------------------------------------------------------ */
/* The measured probe                                                   */
/* ------------------------------------------------------------------ */

function realWhich(cmd) {
  const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [cmd], {
    encoding: 'utf8', windowsHide: true, timeout: 15_000,
  });
  return !r.error && r.status === 0 ? (r.stdout || '').trim().split('\n')[0].trim() : null;
}

function tryRun(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout: 20_000, shell: false });
  return { ok: !r.error && r.status === 0, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}

/**
 * Measure the environment. READ-ONLY: command presence, directory
 * presence, environment variables. Nothing is installed, no emulator is
 * started, nothing in the repository tree is written.
 *
 * Every input is injectable so the unit tests can simulate a machine that
 * HAS the environment and one that does not. The DEFAULTS are the real
 * measurement of THIS machine -- the matrix never invents a probe result.
 *
 * @param {object} [opts]
 * @param {object} [opts.env]       environment variables (default process.env)
 * @param {string} [opts.platform]  process.platform override
 * @param {string} [opts.homedir]   home directory override
 * @param {string} [opts.root]      repository root (farm config lookup)
 * @param {(cmd:string)=>string|null} [opts.which]  command lookup
 * @param {(p:string)=>boolean} [opts.exists]       path existence check
 * @param {(cmd:string,args:string[])=>{ok:boolean,out:string}} [opts.run]
 */
export function probeMobileEnvironment(opts = {}) {
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const homedir = opts.homedir ?? os.homedir();
  const root = opts.root ?? ROOT;
  const which = opts.which ?? realWhich;
  const exists = opts.exists ?? ((p) => { try { return fs.existsSync(p); } catch { return false; } });
  const run = opts.run ?? tryRun;

  // --- Android -------------------------------------------------------------
  const androidHome = env.ANDROID_HOME || '';
  const androidSdkRoot = env.ANDROID_SDK_ROOT || '';
  const candidates = [
    androidHome, androidSdkRoot,
    env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Android', 'Sdk') : '',
    path.join(homedir, 'AppData', 'Local', 'Android', 'Sdk'),
    'C:/Android/Sdk', 'D:/Android/Sdk',
  ].filter(Boolean);
  const sdkDirs = [...new Set(candidates)].filter((d) => exists(path.join(d, 'platform-tools')));
  const adbPath = which('adb')
    || (sdkDirs.length ? path.join(sdkDirs[0], 'platform-tools', platform === 'win32' ? 'adb.exe' : 'adb') : null);
  const emulatorPath = which('emulator')
    || (sdkDirs.length ? path.join(sdkDirs[0], 'emulator', platform === 'win32' ? 'emulator.exe' : 'emulator') : null);
  const emulatorUsable = Boolean(emulatorPath) && (which('emulator') ? true : exists(emulatorPath));
  let avds = [];
  try { avds = fs.readdirSync(path.join(homedir, '.android', 'avd')).filter((n) => n.endsWith('.avd')); }
  catch { /* the directory is absent: no AVD */ }
  if (emulatorUsable) {
    const list = run(emulatorPath, ['-list-avds']);
    if (list.ok && list.out) avds = [...new Set([...avds, ...list.out.split('\n').map((s) => s.trim()).filter(Boolean)])];
  }
  let connectedDevices = [];
  let adbDevicesOutput = '';
  if (adbPath) {
    const devices = run(adbPath, ['devices', '-l']);
    adbDevicesOutput = devices.out;
    if (devices.ok) {
      // A real device is a `device`-state entry that is NOT an emulator
      // (emulator-NNNN). The emulator target counts AVDs, this one counts
      // borrowed hardware.
      connectedDevices = devices.out.split('\n').slice(1)
        .map((l) => l.trim()).filter((l) => /\bdevice\b/.test(l) && !/^emulator-\d+/.test(l))
        .map((l) => l.split(/\s+/)[0]);
    }
  }

  // --- iOS -------------------------------------------------------------------
  const macos = platform === 'darwin';
  const xcrunPath = which('xcrun');
  const simctlPath = which('simctl');
  let simctlAvailable = false;
  let simulators = [];
  if (macos && xcrunPath) {
    const sims = run('xcrun', ['simctl', 'list', 'devices', 'available']);
    simctlAvailable = sims.ok;
    if (sims.ok) simulators = sims.out.split('\n').filter((l) => /\(Shutdown\)|\(Booted\)/.test(l));
  }

  // --- remote farm -------------------------------------------------------------
  const envKeys = Object.keys(env).filter((k) => k.startsWith('ATS_CP_'));
  const configFiles = ['.env', '.env.local', 'farm.config.json', 'device-farm.json']
    .filter((f) => exists(path.join(root, f)));
  const contractPresent = exists(path.join(root, 'server', 'adapters', 'mobile-target.mjs'));

  return {
    platform,
    node: process.version,
    android: {
      androidHome, androidSdkRoot, sdkDirs,
      adbPath: adbPath || null,
      emulatorPath: emulatorUsable ? emulatorPath : null,
      avds, connectedDevices, adbDevicesOutput,
    },
    ios: { macos, xcrunPath: xcrunPath || null, simctlPath: simctlPath || null, simctlAvailable, simulators },
    farm: { envKeys, configFiles, contractPresent },
  };
}

/* ------------------------------------------------------------------ */
/* Dependency evaluation: probe result -> present/evidence per id       */
/* ------------------------------------------------------------------ */

function evaluateDependency(id, probe) {
  const a = probe.android ?? {};
  const i = probe.ios ?? {};
  const f = probe.farm ?? {};
  switch (id) {
    case 'android-sdk':
      return a.sdkDirs?.length
        ? { present: true, evidence: `SDK 目录含 platform-tools：${a.sdkDirs.join(', ')}` }
        : { present: false, evidence: 'ANDROID_HOME/ANDROID_SDK_ROOT 未设置或候选目录均无 platform-tools' };
    case 'adb':
      return a.adbPath
        ? { present: true, evidence: `adb：${a.adbPath}` }
        : { present: false, evidence: 'adb 不在 PATH 且候选 SDK 目录均无 platform-tools' };
    case 'emulator-binary':
      return a.emulatorPath
        ? { present: true, evidence: `emulator：${a.emulatorPath}` }
        : { present: false, evidence: 'emulator 不在 PATH 且 SDK emulator 目录不可用' };
    case 'avd':
      return a.avds?.length
        ? { present: true, evidence: `AVD：${a.avds.join(', ')}` }
        : { present: false, evidence: '无 AVD（~/.android/avd 为空或不存在，emulator -list-avds 无输出）' };
    case 'device-connected':
      return a.connectedDevices?.length
        ? { present: true, evidence: `已连接真机：${a.connectedDevices.join(', ')}` }
        : { present: false, evidence: 'adb devices 无 state=device 的真机（或 adb 不可用）' };
    case 'macos-host':
      return i.macos
        ? { present: true, evidence: 'process.platform = darwin' }
        : { present: false, evidence: `本机为 ${probe.platform}，iOS 工具链只存在于 macOS` };
    case 'xcode-clt':
      return i.xcrunPath
        ? { present: true, evidence: `xcrun：${i.xcrunPath}` }
        : { present: false, evidence: 'xcrun 不在 PATH（无 Xcode 命令行工具）' };
    case 'simctl-devices':
      return i.simctlAvailable && i.simulators?.length
        ? { present: true, evidence: `可用模拟器 ${i.simulators.length} 台` }
        : { present: false, evidence: 'xcrun simctl list devices available 不可用或无可用模拟器' };
    case 'farm-config':
      return (f.envKeys?.length || f.configFiles?.length)
        ? { present: true, evidence: `农场配置：${[...(f.envKeys ?? []), ...(f.configFiles ?? [])].join(', ')}` }
        : { present: false, evidence: 'ATS_CP_* 环境变量未设置且仓库根无农场配置文件' };
    // The dependencies that cannot be measured read-only. They are NEVER
    // assumed present: the honest answer is "not measured here".
    case 'apple-signing':
      return { present: false, evidence: '无法在本机只读实测：需 Apple team ID 签名身份（docs/25 §8.4 硬前提一）' };
    case 'devicectl-runner':
      return { present: false, evidence: '无法在本机只读实测：需经 devicectl 安装 runner 到设备（硬前提二）' };
    case 'coredevice-tunnel':
      return { present: false, evidence: '无法在本机只读实测：需 CoreDevice 隧道与宿主到设备端口可达（硬前提三/四）' };
    case 'remote-runner-deployed':
      return { present: false, evidence: '无法在本机只读实测：ATS-502 远程执行面未部署，无农场端点可探测' };
    case 'session-lease':
      return { present: false, evidence: '无法在本机只读实测：无已登记的 remote-farm 目标与会话' };
    default:
      return { present: false, evidence: `未知依赖 ${id}：没有对应的实测手段` };
  }
}

/* ------------------------------------------------------------------ */
/* The matrix                                                           */
/* ------------------------------------------------------------------ */

/**
 * Build the capability matrix from a MEASURED probe.
 *
 * The status rule is the ONLY rule: `verified` iff every required
 * dependency was measured present. There is no other path to `verified`
 * -- a caller cannot hand this function a status.
 *
 * @param {object} [probe] a probe result (default: measure this machine now)
 */
export function buildCapabilityMatrix(probe = probeMobileEnvironment()) {
  const targets = MOBILE_EXECUTION_TARGETS.map((target) => {
    const declarations = TARGET_DEPENDENCY_DECLARATIONS[target];
    const dependencies = declarations.map((d) => {
      const measured = evaluateDependency(d.id, probe);
      return { ...d, present: measured.present, evidence: measured.evidence };
    });
    const missing = dependencies.filter((d) => d.required && !d.present);
    const status = missing.length === 0 ? 'verified' : 'unverified';
    const reason = status === 'verified'
      ? '全部环境依赖实测在位；执行能力仍需 ATS-603 的 IT 证明（本模块不证明执行）'
      : `未验证：缺 ${missing.map((d) => d.id).join('、')}（逐项原因见 dependencies[].evidence）`;
    return {
      target,
      targetKind: TARGET_KIND_OF[target],
      capabilities: TARGET_CAPABILITY_DECLARATIONS[target].map((c) => ({ ...c })),
      dependencies,
      status,
      reason,
      reproduction: [...REPRODUCTION_STEPS[target]],
      // This module NEVER proves execution. The field is a constant on
      // purpose: a matrix that claimed execution proof would be claiming
      // somebody else's evidence.
      executionProven: false,
    };
  });
  return { version: CAPABILITY_MATRIX_VERSION, basis: 'measured-probe', platform: probe.platform ?? process.platform, targets };
}

/* ------------------------------------------------------------------ */
/* The honesty validator                                                */
/* ------------------------------------------------------------------ */

/**
 * Validate a matrix against the honesty rules. Returns EVERY violation,
 * named per target -- a matrix that fails is not summarised away.
 *
 * The negative controls live here: flipping an unverified entry to
 * verified without measured evidence is `VERIFIED_WITHOUT_EVIDENCE`;
 * removing a dependency declaration is `DEPENDENCIES_UNDECLARED`.
 *
 * @returns {{ok:boolean, violations:{target:string, code:string, message:string}[]}}
 */
export function validateCapabilityMatrix(matrix) {
  const violations = [];
  const push = (target, code, message) => violations.push({ target, code, message });
  if (!matrix || typeof matrix !== 'object' || !Array.isArray(matrix.targets)) {
    return { ok: false, violations: [{ target: '(matrix)', code: 'TARGET_MISSING', message: 'the matrix has no targets array' }] };
  }
  const seen = new Set();
  for (const entry of matrix.targets) {
    const target = entry?.target ?? '(unnamed)';
    seen.add(target);
    if (!MOBILE_EXECUTION_TARGETS.includes(target)) {
      push(target, 'STATUS_INVALID', `unknown target ${target}: not in the closed set`);
      continue;
    }
    // The dependency declaration must exist and cover the declared ids.
    const declared = TARGET_DEPENDENCY_DECLARATIONS[target].map((d) => d.id);
    const deps = Array.isArray(entry.dependencies) ? entry.dependencies : [];
    if (!deps.length) {
      push(target, 'DEPENDENCIES_UNDECLARED', 'the target declares no environment dependencies');
    } else {
      const ids = new Set(deps.map((d) => d?.id));
      for (const id of declared) {
        if (!ids.has(id)) push(target, 'DEPENDENCIES_UNDECLARED', `the dependency ${id} is declared by the module but missing from the matrix entry`);
      }
    }
    // The capability vocabulary is the ATS-601 one.
    for (const c of Array.isArray(entry.capabilities) ? entry.capabilities : []) {
      if (!MOBILE_CAPABILITIES.includes(c?.name)) {
        push(target, 'CAPABILITY_UNKNOWN', `capability ${c?.name} is not in the MOBILE_CAPABILITIES vocabulary`);
      }
    }
    if (entry.status !== 'verified' && entry.status !== 'unverified') {
      push(target, 'STATUS_INVALID', `status ${entry.status} is not in {verified, unverified}`);
      continue;
    }
    if (entry.status === 'verified') {
      // Every required dependency must be MEASURED present. A claim
      // without the measurement is exactly the dishonesty this rule
      // exists to catch.
      const required = TARGET_DEPENDENCY_DECLARATIONS[target].filter((d) => d.required);
      for (const d of required) {
        const actual = deps.find((x) => x?.id === d.id);
        if (!actual || actual.present !== true) {
          push(target, 'VERIFIED_WITHOUT_EVIDENCE', `status is verified but the required dependency ${d.id} was not measured present`);
        }
      }
    } else {
      const reasonOk = typeof entry.reason === 'string' && entry.reason.trim().length > 0;
      const reproOk = Array.isArray(entry.reproduction) && entry.reproduction.length > 0
        && entry.reproduction.every((s) => typeof s === 'string' && s.trim().length > 0);
      if (!reasonOk || !reproOk) {
        push(target, 'UNVERIFIED_WITHOUT_REASON', 'an unverified target must carry a reason and reproduction steps (NFR-013)');
      }
    }
  }
  for (const target of MOBILE_EXECUTION_TARGETS) {
    if (!seen.has(target)) push(target, 'TARGET_MISSING', `the matrix does not declare the target ${target}`);
  }
  return { ok: violations.length === 0, violations };
}

/**
 * The environment dependency declaration, for a caller that only wants
 * the summary: per target the status, the reason, the missing dependency
 * ids and the reproduction steps. It is DERIVED from the matrix -- there
 * is no second source of truth.
 */
export function environmentDeclaration(matrix = buildCapabilityMatrix()) {
  return {
    version: matrix.version,
    basis: matrix.basis,
    platform: matrix.platform,
    note: 'verified 仅指环境依赖实测在位；执行能力由 ATS-603 的 IT 证明，本声明不证明执行（executionProven 恒为 false）。',
    targets: matrix.targets.map((t) => ({
      target: t.target,
      targetKind: t.targetKind,
      status: t.status,
      reason: t.reason,
      missingDependencies: t.dependencies.filter((d) => d.required && !d.present).map((d) => d.id),
      reproduction: [...t.reproduction],
      executionProven: false,
    })),
  };
}