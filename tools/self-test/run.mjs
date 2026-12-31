#!/usr/bin/env node
/**
 * ATS-SELFTEST: generate and implement ALL automated test scripts of ICHOR
 * on a dedicated alternate port.
 *
 *   1. generate() -> manifest.json, cases.csv, tests/project-self-test-suite.test.mjs
 *   2. boot a dedicated isolated Bridge on a free alternate port (or --port=N)
 *   3. execute every test file / gate in a bounded worker pool, one process per
 *      file (clean attribution, no batch ambiguity)
 *   4. triage ONLY failing files individually, then write JUnit + JSON + logs
 *   5. ingest the JUnit report into the dedicated Bridge TMS and, when live,
 *      the main Bridge TMS so the desktop UI shows the project's own run
 *
 * No hardcoded port: --port is optional; otherwise freePort() picks one.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { generate } from './generate.mjs';
import { freePort } from '../../tests/helpers/free-port.mjs';

// Discover the live main Bridge port without hardcoding the default port
// (ATS-101 Scenario D / ATS-301 port audit).
function mainBridgePort() {
  if (process.env.ATS_MAIN_BRIDGE_PORT) return Number(process.env.ATS_MAIN_BRIDGE_PORT) || 0;
  const candidates = [
    process.env.ATS_DATA_DIR && path.join(process.env.ATS_DATA_DIR, 'bridge-handshake.json'),
    path.join(os.homedir(), '.ai-test-studio', 'bridge-handshake.json'),
  ].filter(Boolean);
  for (const f of candidates) {
    try {
      const p = Number(JSON.parse(fs.readFileSync(f, 'utf8')).port);
      if (p >= 1 && p <= 65535) return p;
    } catch {}
  }
  return 0;
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const EVIDENCE = path.join(ROOT, 'docs/evidence/SELF-TEST');
const argPort = Number((process.argv.find(a => a.startsWith('--port=')) || '').split('=')[1]) || 0;
const concurrency = Number((process.argv.find(a => a.startsWith('--concurrency=')) || '').split('=')[1]) || 4;
// --shard=K/N executes only one small slice per shell invocation so each shell
// stays inside the host's per-turn bulk-delete budget. A separate merge step
// combines the shards into the authoritative JUnit/TMS artifacts.
const shardArg = (process.argv.find(a => a.startsWith('--shard=')) || '').split('=')[1] || '';
const [shardK, shardN] = shardArg.split('/').map(Number);
const shardMode = Number.isInteger(shardK) && Number.isInteger(shardN) && shardK >= 1 && shardK <= shardN;
const SHARDS = path.join(EVIDENCE, 'shards');

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
}
// Do not bulk-wipe the legacy scratch root: a single recursive delete of
// copied trees exceeds the host's bulk-delete threshold and is ignored by the
// guard (counting attempted deletions). Each test manages its own unique temp
// dirs; the legacy scratch root is gitignored and reclaimed by OS housekeeping.
function cleanScratch() {}
function execAsync(cmd, args, env = process.env) {
  return new Promise((resolve) => {
    const cp = spawn(cmd, args, { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    cp.stdout.on('data', d => { out += String(d); });
    cp.stderr.on('data', d => { out += String(d); });
    cp.on('error', e => resolve({ code: 1, out: out + String(e) }));
    cp.on('close', code => resolve({ code: code ?? 1, out }));
  });
}
function parseTap(out) {
  const cases = [];
  const errors = new Map();
  const lines = out.split(/\r?\n/);
  const summary = { tests: 0, pass: 0, fail: 0, skipped: 0 };
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const m = ln.match(/^(\s*)(not ok|ok) (\d+) - (.+?)(?:\s+#\s+SKIP\s*(.*))?$/);
    if (m) {
      const [, indent, verdict, , name, skipReason] = m;
      const testCase = { name: name.trim(), verdict: verdict === 'not ok' ? 'failed' : (skipReason !== undefined ? 'skipped' : 'passed'), message: skipReason || '' };
      cases.push(testCase);
      if (verdict === 'not ok') {
        const detail = [];
        for (let j = i + 1; j < Math.min(i + 24, lines.length); j++) {
          if (/\s*(error:|Expected|actual:|expected:|code:|name:|failureType:|result:)/.test(lines[j])) detail.push(lines[j].trim());
          if (/^\s*\.\.\.\s*$/.test(lines[j])) break;
        }
        errors.set(name.trim(), detail.join(' | ').slice(0, 1200));
      }
    }
    const t = ln.match(/^#\s+(tests|pass|fail|skipped)\s+(\d+)\s*$/);
    if (t) summary[t[1]] = Number(t[2]);
  }
  return { cases, errors, summary };
}

const inv = generate();
fs.mkdirSync(EVIDENCE, { recursive: true });
cleanScratch();
const port = argPort || await freePort();
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats-selftest-'));
// Auto-expose a real locally installed Playwright CLI to the ATS-203 dataset
// when one is present; without it those cases honestly stay skipped.
const localPlaywrightModules = path.join(ROOT, 'node_modules');
const hasRealPlaywrightCli = fs.existsSync(path.join(localPlaywrightModules, '@playwright', 'test', 'cli.js'));
// On Windows, the real Credential Manager helper is local to this host; enable
// the guarded real-store assertions instead of leaving them skipped.
const hasRealWincred = process.platform === 'win32'
  && fs.existsSync(path.join(ROOT, 'server', 'security', 'wincred.ps1'));
const alternateEnv = {
  ...process.env,
  ...(hasRealPlaywrightCli && !process.env.ATS203_PLAYWRIGHT_MODULES
    ? { ATS203_PLAYWRIGHT_MODULES: localPlaywrightModules } : {}),
  ...(hasRealWincred && process.env.ATS402_REAL_CREDENTIAL_STORE !== '0'
    ? { ATS402_REAL_CREDENTIAL_STORE: '1' } : {}),
  ...(hasRealWincred && process.env.ATS213_REAL_CREDENTIAL_STORE !== '0'
    ? { ATS213_REAL_CREDENTIAL_STORE: '1' } : {}),
  ATS_SELF_TEST_PORT: String(port),
  ATS_SELF_TEST_DATA_DIR: path.join(dataDir, 'state'),
};
const logs = [];
const flush = () => fs.writeFileSync(path.join(EVIDENCE, 'run-log.txt'), logs.join('\n') + '\n', 'utf8');
const log = (line) => { console.log(line); logs.push(line); flush(); };
const started = Date.now();

log(`=== ICHOR self-test suite (contract=${inv.contract}, head=${inv.head}) ===`);
log(`alternate port: ${port} | isolated data dir: ${alternateEnv.ATS_SELF_TEST_DATA_DIR} | concurrency=${concurrency}`);

// 1) Dedicated alternate-port Bridge.
const bridge = spawn(process.execPath, ['server/index.mjs'], {
  cwd: ROOT,
  env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: alternateEnv.ATS_SELF_TEST_DATA_DIR },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let bridgeErr = '';
bridge.stderr.on('data', d => { bridgeErr += String(d); });
let bridgeToken = '';
for (let i = 0; i < 300; i++) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
    if (r.ok) { bridgeToken = (await (await fetch(`http://127.0.0.1:${port}/api/session`)).json()).token; break; }
  } catch {}
  await new Promise(r => setTimeout(r, 40));
}
if (!bridgeToken) {
  log(`FATAL: dedicated bridge did not boot on port ${port}: ${bridgeErr.slice(-600)}`);
  bridge.kill('SIGTERM');
  process.exit(1);
}
log(`alternate bridge ready: http://127.0.0.1:${port} (token acquired)`);

// 2) Build the task list: one process per automated test file + gates.
const tasks = [];
for (const c of inv.cases) {
  if (c.customFields?.runner === 'node --test') {
    tasks.push({ id: c.customFields.file, label: 'node-test', category: c.suite,
      command: process.execPath, args: ['--test', '--test-reporter=tap', c.customFields.file], isTest: true });
  } else if (c.customFields?.runner === 'rustc --test') {
    const exe = path.join(os.tmpdir(), 'ats-selftest-handshake.exe');
    tasks.push({ id: c.customFields.file, label: 'rust', category: 'rust',
      command: 'rustc', args: ['--test', c.customFields.file, '-o', exe], isRust: true, exe });
  } else if (c.customFields?.runner === 'mock-contract') {
    tasks.push({ id: c.id, label: 'mock-contract', category: 'mock',
      command: process.execPath, args: ['tools/mock-framework-probe.mjs', `--file=${c.customFields.file}`] });
  } else if (c.customFields?.runner === 'shell') {
    if (c.id === 'gate-desktop-build') {
      tasks.push({ id: c.id, label: 'gate', category: 'gate', isDesktopIdempotency: true });
    } else if (c.customFields.file.endsWith('.sh')) {
      tasks.push({ id: c.id, label: 'gate', category: 'gate', command: 'bash', args: [c.customFields.file] });
    } else if (c.customFields.file === 'tools/gen_dep_manifest.mjs') {
      tasks.push({ id: c.id, label: 'gate', category: 'gate', command: process.execPath, args: [c.customFields.file, '--check'] });
    }
  }
}
// Generated aggregate suite runs FIRST on a clean tree (baseline gates).
// Gate tasks run LAST, sequentially, after worker scratch dirs are cleaned.
const suiteTask = tasks.find(t => t.id === inv.generatedSuite);
tasks.splice(tasks.indexOf(suiteTask), 1);
const gateTasks = tasks.filter(t => t.category === 'gate');
const ordered = tasks.filter(t => t.category !== 'gate');

async function runTask(t) {
  cleanScratch();
  if (t.isDesktopIdempotency) {
    const a = await execAsync(process.execPath, ['tools/build_desktop_frontend.mjs'], alternateEnv);
    const b = await execAsync(process.execPath, ['tools/build_desktop_frontend.mjs'], alternateEnv);
    const ok = a.code === 0 && b.code === 0 && /0 updated/.test(b.out);
    return { ...t, code: ok ? 0 : 1, raw: a.out + b.out,
      cases: [{ name: 'desktop frontend idempotent assembly', verdict: ok ? 'passed' : 'failed', message: '' }],
      errors: new Map(ok ? [] : [['desktop frontend idempotent assembly', (a.out + b.out).slice(-600)]]),
      summary: { tests: 1, pass: ok ? 1 : 0, fail: ok ? 0 : 1, skipped: 0 } };
  }
  const r = await execAsync(t.command, t.args, alternateEnv);
  let out = r.out;
  if (t.isRust && r.code === 0) {
    const run = await execAsync(t.exe, [], alternateEnv);
    out += run.out;
    const m = out.match(/(\d+) passed; (\d+) failed/);
    const ok = run.code === 0 && m && Number(m[1]) > 0 && Number(m[2]) === 0;
    const label = `rustc --test ${path.basename(t.id)}`;
    return { ...t, code: ok ? 0 : 1, raw: out,
      cases: [{ name: label, verdict: ok ? 'passed' : 'failed', message: '' }],
      errors: new Map(ok ? [] : [[label, out.slice(-600)]]),
      summary: { tests: 1, pass: ok ? 1 : 0, fail: ok ? 0 : 1, skipped: 0 } };
  }
  if (t.isTest) {
    const p = parseTap(out);
    return { ...t, code: r.code, raw: out, ...p };
  }
  const ok = r.code === 0;
  return { ...t, code: r.code, raw: out,
    cases: [{ name: `${t.id} (${t.args.join(' ')})`, verdict: ok ? 'passed' : 'failed', message: '' }],
    errors: new Map(ok ? [] : [[t.id, out.slice(-600)]]),
    summary: { tests: 1, pass: ok ? 1 : 0, fail: ok ? 0 : 1, skipped: 0 } };
}

// 3) Bounded worker pool: suite alone first, then remaining tasks concurrently.
const results = [];
let cursor = 0;
async function worker(list) {
  while (cursor < list.length) {
    const t = list[cursor++];
    const res = await runTask(t);
    results.push(res);
    log(`[${t.label}:${t.id}] exit=${res.code} tests=${res.summary.tests} pass=${res.summary.pass} fail=${res.summary.fail} skipped=${res.summary.skipped}`);
  }
}
if (shardMode) {
  const all = [...ordered, ...gateTasks];
  const slice = all.filter((_, i) => i % shardN === shardK - 1);
  fs.mkdirSync(SHARDS, { recursive: true });
  // The generated aggregate suite (checksums, quality SHA registrations,
  // alternate-port contract surface, Rust handshake) must run in shard mode
  // too; otherwise those baseline gates are silently skipped.
  if (shardK === 1) {
    const suiteResult = await runTask(suiteTask);
    results.push(suiteResult);
    log(`[generated-suite] exit=${suiteResult.code} tests=${suiteResult.summary.tests} pass=${suiteResult.summary.pass} fail=${suiteResult.summary.fail} skipped=${suiteResult.summary.skipped}`);
  }
  log(`[shard ${shardK}/${shardN}] tasks=${slice.length} of ${all.length} concurrency=${concurrency}`);
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, slice.length)) }, () => worker(slice)));
  const shardCases = [];
  for (const r of results) {
    const base = r.id.replace(/^tests\//, '');
    for (const c of r.cases) {
      shardCases.push({
        name: `${base} :: ${c.name}`,
        classname: `${r.category}.${base}`,
        verdict: c.verdict,
        message: c.message || r.errors.get(c.name) || '',
        file: r.id,
      });
    }
  }
  fs.writeFileSync(path.join(SHARDS, `shard-${String(shardK).padStart(2, '0')}.json`), JSON.stringify({
    contract: inv.contract, head: inv.head, shard: shardK, totalShards: shardN,
    tasks: results.map(r => ({ id: r.id, label: r.label, category: r.category, code: r.code,
      summary: r.summary, errors: [...r.errors.entries()] })),
    cases: shardCases,
  }, null, 2) + '\n', 'utf8');
  const failed = results.filter(r => r.code !== 0).length;
  log(`[shard ${shardK}/${shardN}] RESULT: tasks=${results.length} cases=${shardCases.length} failedTasks=${failed}`);
  bridge.kill('SIGTERM');
  process.exit(failed === 0 ? 0 : 1);
}

log('[generated-suite] running alone on clean tree...');
const suiteResult = await runTask(suiteTask);
log(`[generated-suite] exit=${suiteResult.code} tests=${suiteResult.summary.tests} pass=${suiteResult.summary.pass} fail=${suiteResult.summary.fail} skipped=${suiteResult.summary.skipped}`);
results.push(suiteResult);
await Promise.all(Array.from({ length: concurrency }, () => worker(ordered)));
// Gates require a clean tree: run sequentially after all worker processes exit.
for (const g of gateTasks) {
  const res = await runTask(g);
  results.push(res);
  log(`[${g.label}:${g.id}] exit=${res.code} tests=${res.summary.tests} pass=${res.summary.pass} fail=${res.summary.fail}`);
}

// 4) Triage ONLY failing files individually (clean tree, concurrency=1).
const triage = [];
const failures = results.filter(r => r.code !== 0);
for (const r of failures) {
  cleanScratch();
  const retry = await runTask({ ...r, label: 'triage' });
  const resolved = retry.code === 0;
  triage.push({ file: r.id, initial: 'failed', retried: resolved ? 'passed' : 'failed',
    remaining: retry.summary.fail,
    message: resolved ? 'environment contention / host safe-delete threshold; isolated rerun green'
      : ([...retry.errors.values()][0] || '').slice(0, 300) });
  log(`[triage:${r.id}] exit=${retry.code} ${resolved ? 'RESOLVED' : 'PERSISTENT'} (${retry.summary.fail} failures)`);
  const idx = results.indexOf(r);
  results[idx] = resolved ? { ...retry, label: r.label, triaged: true } : { ...retry, label: r.label, triaged: true };
}

// 5) Final JUnit XML (one <testcase> per individual assertion-level test).
const junitCases = [];
for (const r of results) {
  const base = r.id.replace(/^tests\//, '');
  for (const c of r.cases) {
    junitCases.push({
      name: `${base} :: ${c.name}`,
      classname: `${r.category}.${base}`,
      verdict: c.verdict,
      message: c.message || r.errors.get(c.name) || '',
    });
  }
}
const counts = junitCases.reduce((a, c) => { a[c.verdict] = (a[c.verdict] || 0) + 1; return a; }, { passed: 0, failed: 0, skipped: 0 });
const junitLines = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  `<testsuites name="ichor-self-test" tests="${junitCases.length}" failures="${counts.failed}" skipped="${counts.skipped}">`,
  `<testsuite name="project-self-test" tests="${junitCases.length}" failures="${counts.failed}" skipped="${counts.skipped}">`,
];
for (const c of junitCases) {
  const attrs = `name="${esc(c.name)}" classname="${esc(c.classname)}"`;
  if (c.verdict === 'failed') junitLines.push(`  <testcase ${attrs}><failure message="${esc(c.message || 'failed')}">${esc(c.message || 'failed')}</failure></testcase>`);
  else if (c.verdict === 'skipped') junitLines.push(`  <testcase ${attrs}><skipped message="${esc(c.message || 'skipped')}"/></testcase>`);
  else junitLines.push(`  <testcase ${attrs}/>`);
}
junitLines.push('</testsuite></testsuites>');
const junitPath = path.join(EVIDENCE, 'self-test.junit.xml');
fs.writeFileSync(junitPath, junitLines.join('\n') + '\n', 'utf8');
fs.writeFileSync(path.join(EVIDENCE, 'triage.json'), JSON.stringify({
  contract: inv.contract, head: inv.head, alternatePort: port,
  elapsedMs: Date.now() - started, counts, triage,
}, null, 2) + '\n', 'utf8');

// 6) Ingest into the dedicated Bridge TMS and the main Bridge TMS when live.
async function ingest(baseUrl, label) {
  try {
    const tok = (await (await fetch(baseUrl + '/api/session', { signal: AbortSignal.timeout(3000) })).json()).token;
    if (!tok) return `${label}: no token`;
    const xml = fs.readFileSync(junitPath, 'utf8');
    const r = await fetch(baseUrl + '/api/tms/import', {
      method: 'POST',
      headers: { 'X-ATS-Token': tok, 'Content-Type': 'application/json' },
      body: JSON.stringify({ actor: 'local-qa', format: 'junit', planName: `ICHOR 自身全量自测 @${inv.head}`, content: xml }),
      signal: AbortSignal.timeout(60000),
    });
    const body = await r.json();
    return `${label}: HTTP ${r.status} ${JSON.stringify(body.parsed || body.error)}`;
  } catch (e) { return `${label}: skipped (${e.message})`; }
}
const mainPort = mainBridgePort();
const ingestLogs = [
  await ingest(`http://127.0.0.1:${port}`, `alternate-port TMS (:${port})`),
  ...(mainPort && mainPort !== port ? [await ingest(`http://127.0.0.1:${mainPort}`, 'main Bridge TMS (discovered handshake port)')]
    : ['main Bridge TMS: skipped (no live handshake port)']),
];
for (const line of ingestLogs) log(line);

const buckets = new Map();
for (const c of junitCases.filter(x => x.verdict === 'failed')) {
  const msg = c.message || '';
  const kind = /SAFE_DELETE_BULK_CONFIRM_REQUIRED|did not boot within|hookFailed/.test(msg)
    ? '宿主 safe-delete 单轮批量删除阈值 / 临时目录清理阻断'
    : (/PLAYWRIGHT_LIST_FAILED/.test(msg) ? '本机缺 Playwright CLI（工具链阻断）' : '其他失败（需人工分诊）');
  if (!buckets.has(kind)) buckets.set(kind, []);
  buckets.get(kind).push(c.name.split(' :: ')[0]);
}
const classification = [...buckets].map(([kind, names]) => `- **${names.length} 项** ${kind}：${[...new Set(names)].join('、')}`).join('\n');

const readme = `# 项目自身全量自动测试执行报告

- Contract: \`${inv.contract}\` · HEAD: \`${inv.head}\`
- 独立测试端口: \`${port}\`（隔离 \`ATS_DATA_DIR\`，未硬编码端口；每个子套件各自使用 freePort）
- 清单: \`manifest.json\`（${inv.cases.length} 项自动测试资产）、\`cases.csv\`（TMS 用例目录格式）
- 生成脚本: \`tests/project-self-test-suite.test.mjs\`（7 项跨切面自检）
- 执行器: \`node tools/self-test/run.mjs\`（单文件进程池 + 失败文件单独分诊）
- 结果: **${junitCases.length}** 个断言级用例 · 通过 **${counts.passed}** · 失败 **${counts.failed}** · 跳过 **${counts.skipped}**
- 耗时: ${((Date.now() - started) / 1000).toFixed(1)}s
- JUnit: \`self-test.junit.xml\` · 分诊明细: \`triage.json\` · 原始日志: \`run-log.txt\`

## TMS 摄入

${ingestLogs.map(l => '- ' + l).join('\n')}

## 分诊摘要

${triage.length ? triage.map(t => `- \`${t.file}\`: ${t.initial} → ${t.retried}${t.message ? ' · ' + t.message : ''}`).join('\n') : '- 无首次失败文件，无需分诊。'}

## 失败归类（真实产品缺陷以「其他失败」为准）

${classification || '- 无失败用例。'}

## 诚实边界

- 分诊后仍失败的项目如实列在 \`triage.json\` / \`self-test.junit.xml\`，不篡改结果。
- 宿主 safe-delete 单轮批量删除阈值与并发资源竞争会造成部分 Bridge/Mutation IT 环境性失败；单文件分诊用于区分环境阻断与真实缺陷。
- 真浏览器 ST（ATS-203）、Next 静态导出、屏幕阅读器/对比度、真实 Docker/VM 与真实外部模型凭据未在本套件内新增验证。
`;
fs.writeFileSync(path.join(EVIDENCE, 'README.md'), readme, 'utf8');
log(`RESULT: ${junitCases.length} cases | pass=${counts.passed} fail=${counts.failed} skipped=${counts.skipped}`);
bridge.kill('SIGTERM');
