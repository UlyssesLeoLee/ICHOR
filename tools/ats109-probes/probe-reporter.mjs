#!/usr/bin/env node
/**
 * ATS-109 探针（W3 波次1 泳道F，只承诺探针，不承诺实施）。
 *
 * 判据：实测本机 Playwright CLI 可用性（npx/全局/局部）与真实
 * Reporter/Trace/截图/视频归档链路的现状。环境缺失则「未验证 + 原因 +
 * 复现步骤」，不宣称通过（NFR-013）。
 *
 * 纪律：只读被探针源码（server/adapters/playwright-cli.mjs、
 * playwright-preflight.mjs 只 import 调用其纯函数/只读探测）；不安装、
 * 不下载浏览器、不写仓库树。唯一可能的写入是「条件实测」：只有当
 * preflight 全绿且局部 CLI 在位时，才把夹具跑进 os.tmpdir() 的临时目录
 * （本机不满足条件，该路径不会触发）。幂等，可重复运行。
 *
 * 退出码：0 = 探针完整产出（UNVERIFIED 是诚实结论，不是脚本失败）；
 *          1 = 探针自身执行出错。
 *
 * Usage: node tools/ats109-probes/probe-reporter.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { PLAYWRIGHT_CLI_CANDIDATES, buildPlaywrightArgs, probePlaywrightCli } from '../../server/adapters/playwright-cli.mjs';
import { browserRegistryDir, preflightPlaywright } from '../../server/adapters/playwright-preflight.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FIXTURES = ['examples/real-browser-fixture', 'examples/sample-playwright'];
const rows = [];
const record = (id, verdict, detail) => {
  rows.push({ id, verdict, detail });
  console.log(`\n[${verdict}] ${id}\n  ${detail.replace(/\n/g, '\n  ')}`);
};
const section = (t) => console.log(`\n=== ${t} ===`);

function where(cmd) {
  const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  return !r.error && r.status === 0 ? (r.stdout || '').trim().split('\n')[0].trim() : null;
}

console.log('=== ATS-109 Playwright CLI / Reporter / Trace / screenshot / video probe (W3 lane F) ===');
console.log(`repo root : ${ROOT}`);
console.log(`node      : ${process.version}`);
console.log(`platform  : ${process.platform} ${process.arch} (${os.type()} ${os.release()})`);

// ---- 1. 局部 CLI（仓库根与各夹具） ------------------------------------------
section('1. project-local Playwright CLI (repo root + fixtures)');
const localClis = [];
for (const base of ['.', ...FIXTURES]) {
  const baseDir = path.resolve(ROOT, base);
  const found = PLAYWRIGHT_CLI_CANDIDATES.filter((c) => fs.existsSync(path.join(baseDir, c)));
  console.log(`  ${base}: ${found.length ? found.join(', ') : '(none of the 3 candidates present)'}`);
  if (found.length) localClis.push({ base, baseDir, cli: path.join(baseDir, found[0]) });
}
if (localClis.length) {
  record('1-local-cli', 'PASS', `局部 CLI 在位：${localClis.map((x) => x.cli).join(', ')}（可用性仍由 §4 preflight 与 --help 实测判定）。`);
} else {
  record('1-local-cli', 'UNVERIFIED',
    '仓库根与两个夹具（examples/real-browser-fixture、examples/sample-playwright）均无 node_modules，' +
    '三个候选 CLI 路径（@playwright/test、playwright、playwright-core 的 cli.js）全部不存在。' +
    '仓库纪律为零依赖（不入库 node_modules），局部 CLI 需先在夹具内 npm ci。' +
    '复现步骤：1) cd examples/real-browser-fixture && npm ci（lockfile 已入库，钉死 @playwright/test 1.65.0）；' +
    '2) npx playwright install chromium；3) 重跑本探针。');
}

// ---- 2. 全局 CLI 与 npx ------------------------------------------------------
section('2. global playwright / npx availability');
const globalPw = where('playwright');
const npxPath = where('npx');
console.log(`  playwright on PATH : ${globalPw || '(not found)'}`);
console.log(`  npx on PATH        : ${npxPath || '(not found)'}`);
let npxVersion = null;
if (npxPath) {
  // --no-install：绝不触发下载（FR-009：CLI 来自项目，不由平台下载）。
  const r = spawnSync(npxPath, ['--no-install', 'playwright', '--version'], { encoding: 'utf8', windowsHide: true, timeout: 30_000, shell: process.platform === 'win32' });
  npxVersion = !r.error && r.status === 0 ? (r.stdout || '').trim() : null;
  console.log(`  npx --no-install playwright --version : ${npxVersion || `(failed: ${((r.stdout || '') + (r.stderr || '')).trim().split('\n')[0] || r.error?.code || 'non-zero exit'})`}`);
}
if (globalPw || npxVersion) {
  record('2-global-npx', 'PASS', `全局/npx 可用：${globalPw ? `playwright=${globalPw}` : ''}${npxVersion ? ` npx 解析版本=${npxVersion}` : ''}。注意：平台契约只使用项目局部 CLI（FR-009），全局可用不改变运行链路。`);
} else {
  record('2-global-npx', 'UNVERIFIED',
    'playwright 不在 PATH；npx --no-install 无法解析 playwright（本机无全局安装，且 --no-install 禁止下载）。' +
    '复现步骤：1) npm i -g playwright（或在夹具内 npm ci 后使用局部 CLI）；2) 重跑本探针。' +
    '注意：即使全局可用，Bridge 运行链路仍只认项目局部 CLI（playwright-cli.mjs 的候选路径）。');
}

// ---- 3. 浏览器注册表 ----------------------------------------------------------
section('3. browser registry (read-only)');
const registry = browserRegistryDir({ env: process.env, platform: process.platform, projectRoot: ROOT });
console.log(`  registry dir : ${registry}`);
let installed = [];
try { installed = fs.readdirSync(registry).filter((n) => fs.existsSync(path.join(registry, n, 'INSTALLATION_COMPLETE'))); } catch { /* absent */ }
console.log(`  installed browsers : ${installed.length ? installed.join(', ') : '(none / dir absent)'}`);
if (installed.length) {
  record('3-browsers', 'PASS', `浏览器注册表在位：${registry}，已装 ${installed.join(', ')}。`);
} else {
  record('3-browsers', 'UNVERIFIED',
    `浏览器注册表 ${registry} 不存在或无 INSTALLATION_COMPLETE 标记，本机无已装浏览器。` +
    '复现步骤：1) 在夹具内 npm ci；2) npx playwright install chromium；3) 重跑本探针。');
}

// ---- 4. preflight 与 --help 实测（只读） --------------------------------------
section('4. preflight + installed-CLI --help probe (read-only)');
const fixtureRoot = path.join(ROOT, 'examples/real-browser-fixture');
const preflight = preflightPlaywright(fixtureRoot);
console.log(`  preflight(${fixtureRoot}) ok=${preflight.ok}`);
for (const c of preflight.checks) console.log(`    ${c.name}: ${c.status}`);
for (const e of preflight.errors) console.log(`    ERROR ${e.code} :: ${e.hint}`);
for (const w of preflight.warnings) console.log(`    WARN  ${w.code} :: ${w.hint}`);
let helpProbe = null;
if (preflight.cli) {
  helpProbe = probePlaywrightCli(fixtureRoot);
  console.log(`  probePlaywrightCli helpOk=${helpProbe?.helpOk} options=${helpProbe?.options?.length ?? 0}`);
}
if (preflight.ok && helpProbe?.helpOk) {
  record('4-preflight', 'PASS', `夹具 preflight 全绿且 --help 实测成功，声明选项 ${helpProbe.options.length} 个。`);
} else {
  record('4-preflight', 'UNVERIFIED',
    `夹具 preflight 不通过（${preflight.errors.map((e) => e.code).join(', ') || '无错误但有警告'}），` +
    '本机无法实测已安装 CLI 的 --help 选项面。' +
    '复现步骤：1) cd examples/real-browser-fixture && npm ci；2) npx playwright install chromium；3) 重跑本探针。');
}

// ---- 5. Reporter/Trace/截图/视频 归档链路现状 ----------------------------------
section('5. Reporter / Trace / screenshot / video archive chain (current state)');
// 5a. 参数契约（纯函数演示，不执行）：Bridge 只传已安装 CLI 声明的选项。
const demoVector = buildPlaywrightArgs({ cli: 'node_modules/@playwright/test/cli.js', options: ['reporter', 'output', 'trace', 'workers'], outputDir: path.join(os.tmpdir(), 'ats109-demo'), testFile: null });
console.log(`  buildPlaywrightArgs demo vector : ${JSON.stringify(demoVector)}`);
// 5b. 夹具配置现状（只读）。
const configText = fs.readFileSync(path.join(fixtureRoot, 'playwright.config.ts'), 'utf8');
const hasReporter = /reporter\s*:/.test(configText);
const hasScreenshot = /screenshot\s*:/.test(configText);
const hasVideo = /video\s*:/.test(configText);
const hasTrace = /trace\s*:/.test(configText);
console.log(`  fixture config: reporter=${hasReporter} screenshot=${hasScreenshot} video=${hasVideo} trace=${hasTrace}（未声明者由引擎默认值/CLI 参数决定）`);
// 5c. 历史证据存在性（另一台机器的实测，不构成本机能力）。
const ats107 = fs.existsSync(path.join(ROOT, 'docs/evidence/ATS-107/10-real-browser-it.log'));
console.log(`  docs/evidence/ATS-107/10-real-browser-it.log present : ${ats107}`);

// 5d. 条件实测：只有 preflight 全绿且 CLI 在位才真跑夹具（输出进 tmpdir）。
let chainRun = null;
if (preflight.ok && preflight.cli) {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats109-run-'));
  const args = buildPlaywrightArgs({ cli: preflight.cli, options: helpProbe?.options ?? [], outputDir: outDir, testFile: null });
  const env = { ...process.env, PLAYWRIGHT_JSON_OUTPUT_FILE: path.join(outDir, 'report.json') };
  const r = spawnSync(process.execPath, args, { cwd: fixtureRoot, env, encoding: 'utf8', windowsHide: true, timeout: 180_000 });
  const reportExists = fs.existsSync(path.join(outDir, 'report.json'));
  const resultsDir = path.join(outDir, 'results');
  const walk = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]); } catch { return []; } };
  const files = walk(resultsDir);
  chainRun = {
    exit: r.status, reportExists,
    traces: files.filter((f) => f.endsWith('.zip')).length,
    screenshots: files.filter((f) => /\.(png|jpe?g)$/i.test(f)).length,
    videos: files.filter((f) => /\.(webm|mp4)$/i.test(f)).length,
    outDir,
  };
  console.log(`  conditional real run : exit=${chainRun.exit} report=${chainRun.reportExists} traces=${chainRun.traces} screenshots=${chainRun.screenshots} videos=${chainRun.videos}`);
}
if (chainRun && chainRun.reportExists && chainRun.traces > 0) {
  record('5-archive-chain', 'PASS',
    `条件实测触发：夹具真跑 exit=${chainRun.exit}（1 PASS 1 FAIL 预期 exit=1），report.json 落盘、trace zip ${chainRun.traces} 个、` +
    `截图 ${chainRun.screenshots}、视频 ${chainRun.videos}（截图/视频是否产出取决于夹具配置，未配置不产出是引擎默认行为）。输出在 ${chainRun.outDir}。`);
} else {
  record('5-archive-chain', 'UNVERIFIED',
    '本机未触发条件实测（preflight 不通过/无局部 CLI），Reporter/Trace/截图/视频的真实归档链路未在本机验证。' +
    '现状（只读核对）：参数契约由 buildPlaywrightArgs 保证——只传已安装 CLI 声明的选项（B-01 教训：--screenshot/--video 不是 CLI 选项，' +
    '截图/视频只能来自配置 use.screenshot/use.video）；夹具配置未显式声明 reporter/screenshot/video/trace，' +
    'trace 由 Bridge 的 --trace on 开启；历史实测 docs/evidence/ATS-107/10-real-browser-it.log 来自另一台机器，不构成本机能力。' +
    '复现步骤：1) cd examples/real-browser-fixture && npm ci；2) npx playwright install chromium；' +
    '3) 重跑本探针（条件实测自动触发，输出进临时目录）；4) 如需截图/视频，在夹具配置 use 中声明 screenshot/video 后重跑。');
}

// ---- SUMMARY -------------------------------------------------------------------
section('SUMMARY');
for (const r of rows) console.log(`  ${r.verdict.padEnd(10)} ${r.id}`);
const unverified = rows.filter((r) => r.verdict === 'UNVERIFIED').length;
console.log(`\nRESULT: OK -- 探针完整产出；${unverified}/${rows.length} 项未验证（诚实结论，不宣称任何通过，NFR-013）。`);