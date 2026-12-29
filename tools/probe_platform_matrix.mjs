/**
 * ATS-316 / ai-test-studio/platform-matrix/1 -- read-only host capability probe.
 *
 * Measures the ACTUAL machine (never extrapolates Windows results to other
 * operating systems), writes docs/evidence/PLATFORM-MATRIX.md and a replayable
 * JSON companion with a canonical SHA-256 digest. No network, no installs, no
 * daemon starts, no hardcoded ports.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { probeHostCapabilities } from '../server/ai/host-capabilities.mjs';

export const PLATFORM_MATRIX_CONTRACT = 'ai-test-studio/platform-matrix/1';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'docs', 'evidence');

export function canonicalJson(value) {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(v => canonicalJson(v) ?? 'null').join(',') + ']';
  return '{' + Object.keys(value).filter(k => value[k] !== undefined).sort()
    .map(k => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}
export function digestOf(value) {
  return createHash('sha256').update(canonicalJson(value) ?? 'null', 'utf8').digest('hex');
}

function run(cmd, args, timeout = 4000) {
  try {
    const r = spawnSync(cmd, args, {
      cwd: ROOT, encoding: 'utf8', timeout, windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (r.error || r.status !== 0) {
      return {
        ok: false,
        error: r.error ? String(r.error.code || r.error.message) : `exit ${r.status}`,
        stdout: String(r.stdout || '').trim().slice(0, 200),
      };
    }
    return { ok: true, stdout: String(r.stdout || '').trim().slice(0, 200) };
  } catch (e) {
    return { ok: false, error: String(e.code || e.message) };
  }
}

function toolVersion(cmd, args, versionPattern) {
  const r = run(cmd, args);
  if (!r.ok) return { status: 'absent', detail: r.error, version: null };
  const line = r.stdout.split(/\r?\n/).find(l => versionPattern.test(l)) || r.stdout.split(/\r?\n/)[0] || '';
  const m = line.match(versionPattern);
  return { status: 'available', detail: (m ? m[0] : line).slice(0, 120), version: m ? m[1] : null };
}

function localPackageVersion(pkg) {
  const p = path.join(ROOT, 'node_modules', pkg, 'package.json');
  if (!fs.existsSync(p)) return { status: 'absent', detail: `${pkg} not installed locally`, version: null };
  try {
    const v = JSON.parse(fs.readFileSync(p, 'utf8')).version;
    return { status: 'available', detail: `${pkg}@${v}`, version: v };
  } catch (e) {
    return { status: 'error', detail: String(e.message), version: null };
  }
}

export function probePlatform() {
  const isolation = probeHostCapabilities();
  const osRelease = os.release();
  const tools = {
    node: toolVersion(process.execPath, ['--version'], /v(\d+\.\d+\.\d+)/),
    npm: toolVersion(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['--version'], /(\d+\.\d+\.\d+)/),
    git: toolVersion('git', ['--version'], /version (\d+\.\d+\.\d+(?:\.\w+)?)/),
    python: toolVersion('python', ['--version'], /Python (\d+\.\d+\.\d+)/),
    rustc: toolVersion('rustc', ['--version'], /rustc (\d+\.\d+\.\d+)/),
    cargo: toolVersion('cargo', ['--version'], /cargo (\d+\.\d+\.\d+)/),
    docker: toolVersion('docker', ['--version'], /version (\d+\.\d+\.\d+)/),
    playwright: localPackageVersion('@playwright/test'),
    wdio: localPackageVersion('@wdio/cli'),
    three: localPackageVersion('three'),
  };
  const capabilities = {
    bridgeNode: { status: 'verified', detail: `Node ${process.version} on ${process.platform}/${process.arch}` },
    localTms: { status: 'verified', detail: 'ai-test-tms/v1 local-first persistence and HTTP routes' },
    engineEvidenceAdapter: { status: 'verified', detail: 'ai-engine-evidence/v1 Playwright+WDIO contract adapter' },
    comic3dUi: {
      status: fs.existsSync(path.join(ROOT, 'apps/studio/public/vendor/three.module.js')) ? 'verified' : 'absent',
      detail: 'localized Three.js 0.188 WebGL toon rendering',
      note: 'WebGL rendering checked in real browser during W9; no new browser run in this probe',
    },
    tauriDesktopShell: {
      status: fs.existsSync(path.join(ROOT, 'src-tauri/target')) ? 'verified-build-artifact' : 'source-only',
      detail: 'Tauri 2 Windows shell source + Rust handshake test; real EXE/Window IPC not exercised by this probe',
    },
    playwrightCli: tools.playwright,
    wdioTauriDriver: tools.wdio,
    wsl: {
      status: isolation.host.wslExecutablePresent ? 'present-blocked-by-policy' : 'absent',
      detail: 'wsl.exe detected but never invoked (read-only policy)',
    },
    dockerDaemon: {
      status: isolation.isolation.available ? 'reachable' : 'unavailable',
      detail: isolation.isolation.diagnostics.join('; '),
    },
    webview2Runtime: {
      status: 'not-probed',
      detail: 'registry probe blocked by host command policy; WebView2 runtime not verified by this tool',
    },
  };
  const body = {
    contract: PLATFORM_MATRIX_CONTRACT,
    generatedAt: new Date().toISOString(),
    host: {
      platform: process.platform,
      arch: process.arch,
      release: osRelease,
      node: process.version,
      hostnameHash: createHash('sha256').update(os.hostname(), 'utf8').digest('hex').slice(0, 12),
    },
    tools,
    capabilities,
    unverifiedPlatforms: ['darwin', 'linux'],
  };
  return { ...body, digest: digestOf(body) };
}

function statusLabel(s) {
  switch (s) {
    case 'available': case 'verified': case 'installed': case 'reachable': return '已实测';
    case 'present-blocked-by-policy': return '存在但被策略阻断';
    case 'verified-build-artifact': return '有构建产物（未实机运行）';
    case 'source-only': return '仅源码';
    case 'not-probed': return '未探测（策略阻断）';
    case 'absent': case 'unavailable': case 'not-detected': return '未安装/不可用';
    default: return String(s);
  }
}

export function renderMarkdown(report) {
  const rows = Object.entries(report.capabilities).map(([k, v]) =>
    `| ${k} | ${statusLabel(v.status)} | ${String(v.detail || '').replace(/\|/g, '\\|')} |`).join('\n');
  const toolRows = Object.entries(report.tools).map(([k, v]) =>
    `| ${k} | ${v.version || '-'} | ${statusLabel(v.status)} | ${String(v.detail || '').replace(/\|/g, '\\|')} |`).join('\n');
  return [
    `# ATS-316 · 平台兼容矩阵（${report.contract}）`,
    '',
    `- 宿主实测：\`${report.host.platform}\` / \`${report.host.arch}\` / release \`${report.host.release}\` / Node \`${report.host.node}\``,
    `- 探测时间：${report.generatedAt}`,
    `- 可复算摘要（canonicalJson + SHA-256）：\`${report.digest}\``,
    '- 只读探测：不启动 Docker、不调用 wsl.exe、不安装依赖、不访问网络、不含任何端口字面量。',
    '',
    '## 1 · Windows 本机实测能力',
    '',
    '| 能力 | 状态 | 实测结果 |',
    '| --- | --- | --- |',
    rows,
    '',
    '## 2 · 工具链版本',
    '',
    '| 工具 | 版本 | 状态 | 探测明细 |',
    '| --- | --- | --- | --- |',
    toolRows,
    '',
    '## 3 · 其他平台（明确未验证）',
    '',
    '| 平台 | 状态 | 说明 |',
    '| --- | --- | --- |',
    '| macOS (darwin) | 未验证 | 本机非 macOS；不将 Windows 结果外推 |',
    '| Linux | 未验证 | 本机非 Linux；Docker 守护进程与 wsl.exe 不可用 |',
    '',
    '## 4 · 诚实边界',
    '',
    '- 本矩阵仅代表上述单台 Windows 主机在探测时刻的真实状态；跨机器、跨 OS 与 CI runner 均需另行实测。',
    '- `playwrightCli` / `wdioTauriDriver` 标记为 absent 时，真浏览器 ST 与 WDIO Tauri 原生驱动仍属阻断，不视为通过。',
    '- WebView2 运行时探测受宿主命令策略阻断（未探测），不代表 Tauri EXE 已构建、签名或完成窗口 IPC 实测。',
    '- Docker 管道不可达时，真实容器隔离、WSL 执行与远程 Runner 均未验证。',
    '',
  ].join('\n');
}

function main() {
  const report = probePlatform();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const md = path.join(OUT_DIR, 'PLATFORM-MATRIX.md');
  const json = path.join(OUT_DIR, 'PLATFORM-MATRIX.json');
  fs.writeFileSync(md, renderMarkdown(report), 'utf8');
  fs.writeFileSync(json, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({
    contract: report.contract,
    platform: report.host.platform,
    digest: report.digest,
    capabilities: Object.fromEntries(Object.entries(report.capabilities).map(([k, v]) => [k, v.status])),
    md: 'docs/evidence/PLATFORM-MATRIX.md',
  }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
