#!/usr/bin/env node
/**
 * ATS-114 -- real Windows end-to-end system tests (docs/09 ST-001~024).
 *
 * Drives the portable UI in a real headless Chromium against an isolated
 * Bridge on a freePort(), using a freshly initialised copy of the Playwright
 * fixture repo. Every verdict comes from executed browser/API/Git evidence,
 * never from static inference. Unsupported ST items are explicitly listed as
 * PENDING/BLOCKED in the output rather than claimed as passed.
 *
 * Covered here: ST-001, ST-002, ST-003, ST-005, ST-015, ST-016.
 * Usage: node tools/ats114-probes/st-win-e2e.mjs [--json]
 */
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from '../../tests/helpers/free-port.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE = path.join(ROOT, 'docs', 'evidence', 'ATS-114');
const JSON_ONLY = process.argv.includes('--json');
const results = [];
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function check(id, title, ok, detail) {
  results.push({ id, title, ok: !!ok, detail: detail || '' });
  if (!JSON_ONLY) console.log(`${ok ? 'PASS' : 'FAIL'}  ${id} ${title}${detail ? `  --  ${detail}` : ''}`);
  return !!ok;
}
function git(cwd, ...args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}
async function waitReady(port) {
  for (let i = 0; i < 200; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1000) })).ok) return true; } catch {}
    await new Promise((r) => setTimeout(r, 40));
  }
  return false;
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ats114-win-e2e-'));
const fixture = path.join(tmp, 'fixture');
const dataDir = path.join(tmp, 'state');
fs.mkdirSync(fixture, { recursive: true });
const src = path.join(ROOT, 'examples', 'sample-playwright');
for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
  if (entry.name === 'node_modules') continue;
  fs.cpSync(path.join(src, entry.name), path.join(fixture, entry.name), { recursive: true });
}
git(fixture, 'init', '-q');
git(fixture, 'add', '-A');
git(fixture, '-c', 'user.name=local-qa', '-c', 'user.email=local-qa@localhost', 'commit', '-qm', 'fixture init');
// Make the locally installed Playwright CLI resolvable from the fixture
// without copying thousands of node_modules files or dirtying the repo.
const rootModules = path.join(ROOT, 'node_modules');
if (fs.existsSync(rootModules)) {
  fs.writeFileSync(path.join(fixture, '.git', 'info', 'exclude'), 'node_modules/\n', 'utf8');
  try { fs.symlinkSync(rootModules, path.join(fixture, 'node_modules'), 'junction'); } catch {}
}

const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const bridge = spawn(process.execPath, ['server/index.mjs'], {
  cwd: ROOT,
  env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: dataDir },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let bridgeErr = '';
bridge.stderr.on('data', (b) => { bridgeErr += b.toString(); });
bridge.stdout.on('data', () => {});

// Load the Playwright version whose browser binaries are installed locally
// (examples/real-browser-fixture pins 1.65.0 -> chromium_headless_shell-1254).
const require = createRequire(path.join(ROOT, 'examples', 'real-browser-fixture', 'package.json'));
const { chromium } = require('@playwright/test');
let browser;

try {
  if (!await waitReady(port)) throw new Error(`bridge did not boot: ${bridgeErr.slice(-600)}`);
  const token = (await (await fetch(`${base}/api/session`)).json()).token;
  const api = async (endpoint, method = 'GET', data) => {
    const r = await fetch(base + endpoint, {
      method, headers: { 'X-ATS-Token': token, 'Content-Type': 'application/json' },
      body: data ? JSON.stringify(data) : undefined, signal: AbortSignal.timeout(30000),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };

  browser = await chromium.launch();
  const page = await browser.newPage();
  const consoleErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => consoleErrors.push(e.message));
  const resp = await page.goto(base + '/fallback.html', { waitUntil: 'load' });
  await page.waitForTimeout(600);
  if (!check('ST-001a', 'portable UI loads in real Chromium', resp.status() === 200, `HTTP ${resp.status()}`)) throw new Error('UI did not load');

  // ST-001: add project through the UI; catalog populated; no file copies
  const beforeFiles = fs.readdirSync(fixture).sort().join(',');
  await page.locator('#path').fill(fixture);
  await page.locator('#add').click();
  await page.waitForFunction(() => document.querySelectorAll('#tests .item').length > 0, { timeout: 15000 });
  const itemCount = await page.locator('#tests .item').count();
  const projects = (await api('/api/projects')).body.projects || [];
  const project = projects[0];
  const afterFiles = fs.readdirSync(fixture).sort().join(',');
  check('ST-001', '首次打开并添加项目：工作台显示项目与测试，不复制测试文件',
    itemCount > 0 && projects.length === 1 && beforeFiles === afterFiles && !!project,
    `catalog=${itemCount}, projects=${projects.length}, fixture untouched=${beforeFiles === afterFiles}`);

  // ST-002: Git branch and commit shown in UI match Git CLI
  const cliBranch = git(fixture, 'rev-parse', '--abbrev-ref', 'HEAD');
  const cliSha = git(fixture, 'rev-parse', '--short', 'HEAD');
  const gitText = await page.locator('#git').innerText();
  check('ST-002', 'Git 分支与 dirty 真实显示',
    gitText.includes(cliBranch) && gitText.includes(cliSha) && project?.git?.dirty === false,
    `ui="${gitText}", cli="${cliBranch} · ${cliSha}", api.dirty=${project?.git?.dirty}`);

  // ST-003: search by title filters the catalog
  const firstTitle = (await page.locator('#tests .item').first().innerText()).split('\n')[0].trim();
  const needle = firstTitle.slice(0, Math.min(12, firstTitle.length));
  await page.locator('#search').fill(needle);
  await page.waitForTimeout(200);
  const filtered = await page.locator('#tests .item').count();
  await page.locator('#search').fill('');
  await page.waitForTimeout(200);
  const restored = await page.locator('#tests .item').count();
  check('ST-003', '按标题搜索测试：结果过滤准确、点击可打开',
    needle.length > 0 && filtered > 0 && filtered < itemCount && restored === itemCount,
    `needle="${needle}", all=${itemCount}, filtered=${filtered}, restored=${restored}`);

  // ST-005: edit & save in UI changes workspace file, creates NO git commit
  await page.locator('#tests .item').first().click();
  await page.waitForFunction(() => document.querySelector('#editor')?.value?.length > 0, { timeout: 10000 });
  const sourceName = (await page.locator('#subtitle').innerText()).trim();
  const headBefore = git(fixture, 'rev-parse', 'HEAD');
  const original = await page.locator('#editor').inputValue();
  const originalDisk = fs.readFileSync(path.join(fixture, sourceName));
  const updated = original + '\n// ATS-114 ST-005: UI save does not auto-commit\n';
  const source = await api(`/api/projects/${project.id}/source?file=${encodeURIComponent(sourceName)}`);
  await page.locator('[data-tab="code"]').click();
  await page.locator('#editor').fill(updated);
  await page.locator('#save').click();
  await page.waitForTimeout(500);
  const saveToast = await page.locator('#toast').innerText();
  const disk = fs.readFileSync(path.join(fixture, sourceName), 'utf8');
  const headAfter = git(fixture, 'rev-parse', 'HEAD');
  const dirtyFiles = git(fixture, 'status', '--porcelain') || '';
  // Restore the fixture through the UI so the probe leaves no mutation.
  await page.locator('#editor').fill(original);
  await page.locator('#save').click();
  await page.waitForTimeout(400);
  const restoreToast = await page.locator('#toast').innerText();
  // Restore exact original bytes for fixture hygiene (the browser textarea
  // normalises CRLF, so a UI write-back of the original text is not always
  // byte-identical to the committed fixture).
  fs.writeFileSync(path.join(fixture, sourceName), originalDisk);
  check('ST-005', '修改后保存不自动 commit',
    disk.includes('ATS-114 ST-005') && headBefore === headAfter && dirtyFiles.includes(sourceName)
      && saveToast.includes('保存成功') && restoreToast.includes('保存成功')
      && git(fixture, 'status', '--porcelain') === '',
    `head unchanged=${headBefore === headAfter}, dirty during edit=${dirtyFiles.trim()}, final git status="${(git(fixture, 'status', '--porcelain') || '').trim()}", toast="${saveToast}", restoreToast="${restoreToast}", sourceApi=${source.status}`);

  // Run via UI to produce real evidence for ST-016
  await page.locator('[data-tab="runs"]').click();
  await page.locator('#run').click();
  let run = null;
  for (let i = 0; i < 120; i++) {
    const body = (await api('/api/runs')).body;
    run = body?.runs?.[0];
    if (['passed', 'failed', 'error', 'cancelled', 'interrupted'].includes(run?.status)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  const terminal = ['passed', 'failed', 'error', 'cancelled', 'interrupted'].includes(run?.status);

  // ST-015: path traversal must be refused on source and artifact endpoints
  const escapePaths = ['../../package.json', '../package.json', '/etc/passwd', 'C:\\Windows\\win.ini'];
  const traversal = [];
  for (const p of escapePaths) {
    const r1 = await fetch(`${base}/api/projects/${project.id}/source?file=${encodeURIComponent(p)}`, {
      headers: { 'X-ATS-Token': token }, signal: AbortSignal.timeout(5000),
    });
    const r2 = await fetch(`${base}/api/runs/${run?.id || 'x'}/artifact?file=${encodeURIComponent(p)}`, {
      headers: { 'X-ATS-Token': token }, signal: AbortSignal.timeout(5000),
    });
    traversal.push({ path: p, source: r1.status, artifact: r2.status });
  }
  const allRefused = traversal.every((t) => t.source >= 400 && t.artifact >= 400);
  check('ST-015', '路径穿越测试：不能读取外部私密文件', allRefused, JSON.stringify(traversal));

  // ST-016: every archived evidence file matches its SHA-256 in the manifest
  let checked = 0; const mismatches = [];
  if (run?.id) {
    const man = (await api(`/api/runs/${run.id}/manifest`)).body?.manifest;
    const files = man?.artifacts || [];
    for (const f of files) {
      const rel = typeof f === 'string' ? f : f.file || f.path;
      const digest = typeof f === 'string' ? null : f.sha256 || f.digest;
      if (!rel) continue;
      const r = await fetch(`${base}/api/runs/${run.id}/artifact?file=${encodeURIComponent(rel)}`, {
        headers: { 'X-ATS-Token': token }, signal: AbortSignal.timeout(10000),
      });
      if (!r.ok) { mismatches.push(`${rel}: HTTP ${r.status}`); continue; }
      const actual = sha(Buffer.from(await r.arrayBuffer()));
      checked++;
      if (digest && actual !== digest) mismatches.push(`${rel}: ${digest} != ${actual}`);
    }
  }
  check('ST-016', '证据哈希一致：sha256 与 manifest 对应',
    terminal && checked > 0 && mismatches.length === 0 && consoleErrors.length === 0,
    `run=${run?.id}, status=${run?.status}, checked=${checked}, mismatches=${mismatches.length}, consoleErrors=${consoleErrors.length}: ${consoleErrors.join(' | ').slice(0, 300)}`);

  const summary = { contract: 'ai-test-studio/ats114-win-e2e', head: git(ROOT, 'rev-parse', '--short', 'HEAD'),
    timestamp: new Date().toISOString(), passed: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length,
    results, blocked: ['ST-013 离线断网', 'ST-014 同 LAN 他机', 'ST-020 macOS/Linux', 'ST-023 网络抓包', 'ST-010/011/012/018/019/021/024 尚未纳入本探针'] };
  fs.mkdirSync(EVIDENCE, { recursive: true });
  fs.writeFileSync(path.join(EVIDENCE, 'st-win-e2e.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
  console.log(`RESULT: ${summary.passed} passed / ${summary.failed} failed / ${summary.blocked.length} blocked`);
  process.exitCode = summary.failed === 0 ? 0 : 1;
} catch (e) {
  check('ST-HARNESS', 'probe completed', false, String(e?.stack || e));
  console.log('RESULT: HARNESS FAILURE');
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  bridge.kill('SIGTERM');
}
