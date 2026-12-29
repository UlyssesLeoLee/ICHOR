#!/usr/bin/env node
/**
 * ATS-114 -- extended real Windows E2E system tests (docs/09 ST-001~024).
 *
 * Drives the portable UI in a real Chromium against an isolated Bridge on a
 * freePort(), with independent local Git fixture repositories. Every verdict
 * comes from executed browser / API / Git / process evidence, never from
 * static inference. Items requiring absent external environments are listed
 * explicitly as blocked in the JSON output rather than claimed as passed.
 *
 * Covered here (in addition to st-win-e2e.mjs):
 *   ST-004, ST-006, ST-007, ST-008, ST-009, ST-010, ST-011, ST-012,
 *   ST-013a, ST-014a, ST-018, ST-019, ST-023, ST-024.
 *
 * Usage: node tools/ats114-probes/st-win-e2e-ext.mjs [--json]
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function check(id, title, ok, detail) {
  results.push({ id, title, ok: !!ok, detail: detail || '' });
  if (!JSON_ONLY) console.log(`${ok ? 'PASS' : 'FAIL'}  ${id} ${title}${detail ? `  --  ${detail}` : ''}`);
  return !!ok;
}
function git(cwd, ...args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}
async function waitReady(port, proc) {
  for (let i = 0; i < 250; i++) {
    if (proc && proc.exitCode !== null) return false;
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1000) })).ok) return true; } catch {}
    await sleep(40);
  }
  return false;
}
const CONFIG = `import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: './tests', timeout: 45000, retries: 0, use: { screenshot: 'only-on-failure' } });
`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ats114-ext-'));
const modules = path.join(ROOT, 'examples', 'real-browser-fixture', 'node_modules');

function makeFixture(name, files, withModules = true) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'playwright.config.ts'), CONFIG, 'utf8');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, private: true }), 'utf8');
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  git(dir, 'init', '-q');
  if (withModules) {
    fs.writeFileSync(path.join(dir, '.git', 'info', 'exclude'), 'node_modules/\n', 'utf8');
    try { fs.symlinkSync(modules, path.join(dir, 'node_modules'), 'junction'); } catch {}
  }
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=local-qa', '-c', 'user.email=local-qa@localhost', 'commit', '-qm', 'fixture init');
  return dir;
}

const passSpec = `import { test, expect } from '@playwright/test';
function helper(page) { return page.locator('#t'); }
test('首页响应正常 @REQ-001', async ({ page }) => {
  await page.goto('data:text/html,<input id="q"><h1 id="t">hello</h1>');
  await page.fill('#q', 'hello');
  await expect(helper(page)).toHaveText('hello');
});
test('按钮交互正常 @REQ-002', async ({ page }) => {
  await page.setContent('<button id="b">go</button><h1 id="t">ok</h1>');
  await page.click('#b');
  await expect(page.locator('#t')).toHaveText('ok');
});
`;
const otherSpec = `import { test, expect } from '@playwright/test';
test('独立脚本用例 @REQ-002', async ({ page }) => {
  await page.setContent('<p id="p">other</p>');
  await expect(page.locator('#p')).toHaveText('other');
});
`;
const failSpec = `import { test, expect } from '@playwright/test';
test('故意失败用于证据验证', async ({ page }) => {
  await page.setContent('<h1 id="t">actual</h1>');
  await expect(page.locator('#t')).toHaveText('expected-mismatch');
});
`;
const slowSpec = `import { test, expect } from '@playwright/test';
test('长等待用于中断验证', async ({ page }) => {
  await page.setContent('<p>waiting</p>');
  await page.waitForTimeout(45000);
  await expect(page.locator('p')).toHaveText('waiting');
});
`;
const REQS = [
  { uid: 'REQ-001', title: '首页可访问', status: 'approved', type: 'functional' },
  { uid: 'REQ-002', title: '入口可交互', status: 'approved', type: 'functional' },
];
const LINKS = [
  { from: 'REQ-001', to: 'pass.spec.ts::首页响应正常 @REQ-001', type: 'verified_by' },
  { from: 'REQ-002', to: 'pass.spec.ts::按钮交互正常 @REQ-002', type: 'verified_by' },
];
const fPass = makeFixture('pass', {
  'tests/pass.spec.ts': passSpec,
  'tests/other.spec.ts': otherSpec,
  '.aitest/requirements.json': JSON.stringify(REQS, null, 2),
  '.aitest/traceability.json': JSON.stringify(LINKS, null, 2),
});
const fFail = makeFixture('fail', { 'tests/fail.spec.ts': failSpec });
const fSlow = makeFixture('slow', { 'tests/slow.spec.ts': slowSpec });
const fNoModules = makeFixture('nomodules', { 'tests/pass.spec.ts': passSpec }, false);

const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const dataDir = path.join(tmp, 'state');
const bridge = spawn(process.execPath, ['server/index.mjs'], {
  cwd: ROOT,
  env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: dataDir },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let bridgeErr = '';
bridge.stderr.on('data', (b) => { bridgeErr += b.toString(); });
bridge.stdout.on('data', () => {});

// Playwright 1.65.0 from the real-browser fixture matches the installed
// chromium-1254 binaries on this Windows host.
const require = createRequire(path.join(ROOT, 'examples', 'real-browser-fixture', 'package.json'));
const { chromium } = require('@playwright/test');
let browser;

async function terminalRun(api, runId, timeoutMs = 120000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const r = (await api(`/api/runs/${runId}`)).body?.run;
    if (r && ['passed', 'failed', 'error', 'cancelled', 'interrupted'].includes(r.status)) return r;
    await sleep(250);
  }
  return (await api(`/api/runs/${runId}`)).body?.run || null;
}
async function latestRun(api) {
  const runs = (await api('/api/runs')).body?.runs || [];
  return runs[0] || null;
}
async function waitRun(api, predicate, timeoutMs = 120000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const r = await latestRun(api);
    if (r && predicate(r)) return r;
    await sleep(250);
  }
  return await latestRun(api);
}

try {
  if (!await waitReady(port, bridge)) throw new Error(`bridge did not boot: ${bridgeErr.slice(-600)}`);
  const token = (await (await fetch(`${base}/api/session`)).json()).token;
  const api = async (endpoint, method = 'GET', data) => {
    const r = await fetch(base + endpoint, {
      method, headers: { 'X-ATS-Token': token, 'Content-Type': 'application/json' },
      body: data ? JSON.stringify(data) : undefined, signal: AbortSignal.timeout(60000),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const trust = async (projectId) => api(`/api/projects/${projectId}/trust`, 'POST', {
    trust: 'trusted', acknowledge: ['script-execution', 'trace-evidence'],
  });
  const addProject = async (p) => {
    const r = await api('/api/projects', 'POST', { path: p });
    if (r.status !== 201) throw new Error(`add project failed: ${r.status} ${JSON.stringify(r.body)}`);
    const id = r.body.project.id;
    await trust(id);
    return id;
  };

  browser = await chromium.launch();
  const context = await browser.newContext();
  const page = await context.newPage();
  // The portable UI refreshes its run selector every 2s; dispatch real DOM
  // click events directly so periodic DOM churn cannot stall actionability.
  const uiClick = (selector) => page.locator(selector).evaluate((el) => el.click());
  // ST-013a / ST-023: hard-block every non-loopback request from the browser
  // and record every attempted URL. Local Bridge traffic is allowed.
  const urls = [];
  const blockedExternal = [];
  await context.route('**/*', (route) => {
    const url = route.request().url();
    urls.push(url);
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(url) || url.startsWith('data:') || url.startsWith('blob:')) {
      return route.continue();
    }
    blockedExternal.push(url);
    return route.abort();
  });
  const consoleErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => consoleErrors.push(e.message));

  await page.goto(base + '/fallback.html', { waitUntil: 'load' });
  await page.locator('#path').fill(fPass);
  await page.locator('#add').click();
  await page.waitForFunction(() => document.querySelectorAll('#tests .item').length > 0, { timeout: 20000 });
  const pPass = (await api('/api/projects')).body.projects[0].id;
  await trust(pPass);
  const catalogPass = (await api(`/api/projects/${pPass}/tests`)).body;
  const passTest = catalogPass.tests.find((t) => t.file === 'tests/pass.spec.ts');
  const otherTest = catalogPass.tests.find((t) => t.file === 'tests/other.spec.ts');

  // ST-004: code view shows the complete source (no syntax loss) and saves edits
  await page.locator('#tests .item').filter({ hasText: '首页响应正常' }).first().click();
  await page.waitForFunction(() => document.querySelector('#editor')?.value?.length > 0, { timeout: 10000 });
  await page.locator('[data-tab="code"]').click();
  const editorValue = await page.locator('#editor').inputValue();
  const diskValue = fs.readFileSync(path.join(fPass, 'tests/pass.spec.ts'), 'utf8');
  const norm = (s) => s.replace(/\r\n/g, '\n').trim();
  check('ST-004', '代码查看与编辑：完整展示原代码，不丢语法内容',
    norm(editorValue) === norm(diskValue) && editorValue.includes('function helper(page)'),
    `editor=${editorValue.length} chars, disk=${diskValue.length} chars, equal=${norm(editorValue) === norm(diskValue)}, helper=true`);

  // ST-006: external IDE edit is never overwritten by a stale UI draft
  const extMarker = '\n// ATS-114 ST-006: external IDE edit\n';
  const originalPass = fs.readFileSync(path.join(fPass, 'tests/pass.spec.ts'), 'utf8');
  fs.writeFileSync(path.join(fPass, 'tests/pass.spec.ts'), originalPass + extMarker, 'utf8');
  await page.locator('#editor').fill(originalPass + '\n// ATS-114 ST-006: stale UI draft\n');
  await page.locator('#save').click();
  await page.waitForTimeout(500);
  const conflictToast = await page.locator('#toast').innerText();
  const diskAfterConflict = fs.readFileSync(path.join(fPass, 'tests/pass.spec.ts'), 'utf8');
  fs.writeFileSync(path.join(fPass, 'tests/pass.spec.ts'), originalPass, 'utf8');
  check('ST-006', '外部编辑冲突：明确冲突提示，不覆盖 IDE 修改',
    conflictToast.includes('外部编辑冲突') && diskAfterConflict.includes('external IDE edit') && !diskAfterConflict.includes('stale UI draft'),
    `toast="${conflictToast}", IDE edit preserved=${diskAfterConflict.includes('external IDE edit')}, UI draft rejected=${!diskAfterConflict.includes('stale UI draft')}`);

  // ST-007: graph projection and complex TypeScript coexist
  await page.locator('[data-tab="graph"]').click();
  const nodes = await page.locator('#graph-list .node').count();
  const kinds = await page.locator('#graph-list .node small').allInnerTexts();
  check('ST-007', '图形和复杂代码并存：goto+fill+expect+helper 可解释步骤显示',
    nodes >= 4 && kinds.some((k) => k.includes('NAVIGATE')) && kinds.some((k) => k.includes('INPUT')) && kinds.some((k) => k.includes('ASSERT'))
      && editorValue.includes('function helper(page)'),
    `nodes=${nodes}, kinds=${kinds.map((k) => k.split(' ')[0]).join(',')}, helper preserved=true`);

  // ST-018: requirement relations shown in the UI
  await page.locator('[data-tab="lineage"]').click();
  await page.waitForTimeout(200);
  const relations = await page.locator('#relations').innerText();
  check('ST-018', '需求关系界面：显示 REQ-001/2 与用例映射',
    relations.includes('REQ-001') && relations.includes('REQ-002') && relations.includes('pass.spec.ts'),
    `relations="${relations.replace(/\s+/g, ' ').slice(0, 220)}"`);

  // ST-008: run ALL passing tests through the UI (reload clears `selected`)
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelectorAll('#tests .item').length > 0, { timeout: 20000 });
  await uiClick('[data-tab="runs"]');
  await uiClick('#run');
  const rAll = await waitRun(api, (r) => ['passed', 'failed', 'error'].includes(r.status) && r.file === null, 120000);
  const manAll = rAll?.id ? (await api(`/api/runs/${rAll.id}/manifest`)).body?.manifest : null;
  const filesAll = (manAll?.artifacts || []).map((f) => (typeof f === 'string' ? f : f.file || f.path));
  const htmlArtifact = filesAll.find((f) => /html/i.test(f));
  const htmlBody = htmlArtifact ? await fetch(`${base}/api/runs/${rAll.id}/artifact?file=${encodeURIComponent(htmlArtifact)}`, {
    headers: { 'X-ATS-Token': token }, signal: AbortSignal.timeout(15000),
  }) : null;
  const passedCases = rAll?.summary?.cases || [];
  check('ST-008', '执行全部 passing 项目：Run passed 且 HTML 报告可下载',
    rAll?.status === 'passed' && passedCases.length >= 3
      && passedCases.every((c) => c.status === 'expected' || c.status === 'passed')
      && htmlBody?.ok && (await htmlBody.arrayBuffer()).byteLength > 0,
    `run=${rAll?.id}, status=${rAll?.status}, cases=${passedCases.length} [${passedCases.map((c) => c.status).join(',')}], html=${htmlArtifact}, htmlHttp=${htmlBody?.status}`);

  // ST-009: execute ONLY the selected file
  await page.locator('#search').fill('独立脚本用例');
  await page.waitForTimeout(150);
  await uiClick('#tests .item');
  await page.locator('#search').fill('');
  await uiClick('#run');
  const rOne = await waitRun(api, (r) => r.id !== rAll?.id && ['passed', 'failed', 'error'].includes(r.status), 120000);
  const oneCases = rOne?.summary?.cases || [];
  check('ST-009', '只执行指定脚本：仅文件中用例被执行',
    rOne?.status === 'passed' && rOne?.file === otherTest?.file && oneCases.length === 1
      && oneCases[0].title.includes('独立脚本用例'),
    `run=${rOne?.id}, file=${rOne?.file}, cases=${oneCases.map((c) => c.title).join(',')}`);

  // ST-012: repeated runs never overwrite history or artifacts
  const repeatIds = [];
  for (let i = 0; i < 3; i++) {
    const submitted = await api(`/api/projects/${pPass}/run`, 'POST', { file: 'tests/pass.spec.ts' });
    if (submitted.status !== 202) throw new Error(`repeat run submit failed: ${submitted.status}`);
    const r = await terminalRun(api, submitted.body.run.id, 120000);
    repeatIds.push(r);
  }
  const distinct = new Set(repeatIds.map((r) => r?.id)).size;
  const manifestsOk = [];
  for (const r of repeatIds) {
    const m = (await api(`/api/runs/${r?.id}/manifest`)).body?.manifest;
    manifestsOk.push(Boolean(m?.artifacts?.length));
  }
  check('ST-012', '多次重复执行不覆盖：3 个独立 run IDs 与独立历史报告',
    distinct === 3 && repeatIds.every((r) => r?.status === 'passed') && manifestsOk.every(Boolean),
    `ids=${repeatIds.map((r) => r?.id).join(',')}, manifests=${manifestsOk.join(',')}`);

  // ST-011: failing run still exposes downloadable JSON/HTML/trace/screenshot
  const pFail = await addProject(fFail);
  const subFail = await api(`/api/projects/${pFail}/run`, 'POST', { file: 'tests/fail.spec.ts' });
  const rFail = await terminalRun(api, subFail.body.run.id, 120000);
  const manFail = (await api(`/api/runs/${rFail.id}/manifest`)).body?.manifest;
  const attFail = (manFail?.artifacts || []).map((f) => (typeof f === 'string' ? f : f.file || f.path));
  const wantKinds = [/report\.json$/i, /\.html$/i, /trace\.zip$/i, /\.png$/i];
  const foundKinds = wantKinds.map((re) => attFail.find((f) => re.test(f)) || null);
  const fetched = await Promise.all(foundKinds.filter(Boolean).map(async (f) => {
    const r = await fetch(`${base}/api/runs/${rFail.id}/artifact?file=${encodeURIComponent(f)}`, {
      headers: { 'X-ATS-Token': token }, signal: AbortSignal.timeout(15000),
    });
    return { file: f, status: r.status, size: (await r.arrayBuffer()).byteLength };
  }));
  check('ST-011', '失败后仍可看证据：JSON/HTML/trace.zip/截图均可下载',
    rFail?.status === 'failed' && foundKinds.every(Boolean) && fetched.every((x) => x.status === 200 && x.size > 0),
    `status=${rFail?.status}, kinds=${foundKinds.join(' | ')}, fetched=${fetched.map((x) => `${x.file}:${x.size}B`).join(',')}`);

  // ST-010: stop a long-running test through the UI stop button
  const pSlow = await addProject(fSlow);
  const subSlow = await api(`/api/projects/${pSlow}/run`, 'POST', { file: 'tests/slow.spec.ts' });
  const slowId = subSlow.body.run.id;
  await sleep(1500);
  await uiClick('#refresh');
  await page.waitForTimeout(300);
  await page.locator('#project').selectOption(pSlow);
  await sleep(300);
  await uiClick('#refresh');
  await page.waitForSelector('#stop:not(.hide)', { timeout: 15000 });
  await uiClick('#stop');
  const rSlow = await terminalRun(api, slowId, 60000);
  const slowCases = rSlow?.summary?.cases || [];
  check('ST-010', '中断长测试：点击停止标记 cancelled/interrupted，不产生 false pass',
    ['cancelled', 'interrupted'].includes(rSlow?.status) && !slowCases.some((c) => c.status === 'expected'),
    `run=${rSlow?.id}, status=${rSlow?.status}, cases=${slowCases.map((c) => c.status).join(',') || 'none'}`);

  // ST-013a: full local workflow under browser-level external-network block
  const externalFromPage = blockedExternal.slice();
  // The single 409 (Conflict) console line is the intentional STALE_EDIT_CONFLICT
  // response asserted by ST-006; it is not an unexpected browser error.
  const unexpectedConsoleErrors = consoleErrors.filter((m) => !/409 \(Conflict\)/.test(m));
  check('ST-013a', '离线工作（阻断全部非回环网络）：本地扫描、编辑与测试运行仍可用',
    externalFromPage.length === 0 && rAll?.status === 'passed' && rOne?.status === 'passed'
      && unexpectedConsoleErrors.length === 0,
    `blocked external requests=${externalFromPage.length}, unexpectedConsoleErrors=${unexpectedConsoleErrors.length}: ${unexpectedConsoleErrors.join(' | ').slice(0, 300)}`);

  // ST-023: no automatic outbound traffic during the entire UI workflow
  const nonLoopback = urls.filter((u) => !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(u) && !u.startsWith('data:') && !u.startsWith('blob:'));
  check('ST-023', '数据不自动离开本地：浏览器全链路请求均为本机回环地址',
    urls.length > 20 && nonLoopback.length === 0,
    `total requests=${urls.length}, non-loopback=${nonLoopback.length}`);

  // ST-014a: non-loopback host is rejected by the Bridge's Host/bind policy
  const lanIp = Object.values(os.networkInterfaces()).flat().find((x) => x && x.family === 'IPv4' && !x.internal)?.address;
  let lanStatus = 'no-lan-ip';
  if (lanIp) {
    try {
      const r = await fetch(`http://${lanIp}:${port}/api/health`, { signal: AbortSignal.timeout(2500) });
      lanStatus = `HTTP ${r.status}`;
    } catch (e) { lanStatus = e.cause?.code || e.name || 'REFUSED'; }
  }
  const loopbackOk = (await fetch(`${base}/api/health`)).ok;
  check('ST-014a', '远程主机访问拒绝：非回环地址访问被拒，回环正常',
    loopbackOk && (lanStatus === 'ECONNREFUSED' || lanStatus === 'HTTP 400' || lanStatus === 'INVALID_HOST'),
    `lanIp=${lanIp || 'none'}, lanResult=${lanStatus}, loopback=200`);

  // ST-019: 500 tests / 100 files indexing performance
  const bigDir = path.join(tmp, 'big');
  fs.mkdirSync(path.join(bigDir, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(bigDir, 'playwright.config.ts'), CONFIG, 'utf8');
  fs.writeFileSync(path.join(bigDir, 'package.json'), JSON.stringify({ name: 'big', private: true }), 'utf8');
  for (let f = 0; f < 100; f++) {
    const cases = [];
    for (let i = 0; i < 5; i++) cases.push(`test('case f${f} c${i}', async ({ page }) => { await page.setContent('<p>ok</p>'); });`);
    fs.writeFileSync(path.join(bigDir, 'tests', `spec-${String(f).padStart(3, '0')}.spec.ts`),
      `import { test } from '@playwright/test';\n${cases.join('\n')}\n`, 'utf8');
  }
  git(bigDir, 'init', '-q'); git(bigDir, 'add', '-A');
  git(bigDir, '-c', 'user.name=local-qa', '-c', 'user.email=local-qa@localhost', 'commit', '-qm', 'big fixture');
  const t0 = Date.now();
  const pBig = await addProject(bigDir);
  const bigCatalog = (await api(`/api/projects/${pBig}/tests`)).body;
  const indexMs = Date.now() - t0;
  check('ST-019', '大仓库用例索引性能：500 tests / 100 files 目标 3 秒内',
    bigCatalog.tests.length === 500 && bigCatalog.files.length === 100 && indexMs < 3000,
    `tests=${bigCatalog.tests.length}, files=${bigCatalog.files.length}, elapsed=${indexMs}ms`);

  // ST-024c: missing local Playwright CLI produces an explicit error
  const pNo = await addProject(fNoModules);
  const subNo = await api(`/api/projects/${pNo}/run`, 'POST', { file: 'tests/pass.spec.ts' });
  const rNo = await terminalRun(api, subNo.body.run.id, 60000);
  check('ST-024c', '缺 Playwright CLI：显式错误而非模拟成功',
    rNo?.status === 'error' && /PLAYWRIGHT_NOT_INSTALLED|no local Playwright CLI/i.test(rNo?.error || rNo?.log || ''),
    `status=${rNo?.status}, error="${(rNo?.error || rNo?.log || '').slice(0, 180)}"`);

  // ST-024b: corrupted state file makes the Bridge refuse to boot explicitly
  const corruptDir = path.join(tmp, 'corrupt-state');
  fs.mkdirSync(corruptDir, { recursive: true });
  fs.writeFileSync(path.join(corruptDir, 'state.json'), '{ "schema": 1, "projects": ', 'utf8');
  const corruptPort = await freePort();
  const corrupt = spawn(process.execPath, ['server/index.mjs'], {
    cwd: ROOT, env: { ...process.env, ATS_PORT: String(corruptPort), ATS_DATA_DIR: corruptDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let corruptErr = '';
  corrupt.stderr.on('data', (b) => { corruptErr += b.toString(); });
  const corruptExit = await new Promise((resolve) => {
    const t = setTimeout(() => { corrupt.kill('SIGTERM'); resolve('timeout'); }, 15000);
    corrupt.on('exit', (code) => { clearTimeout(t); resolve(code); });
  });
  const stateUntouched = fs.readFileSync(path.join(corruptDir, 'state.json'), 'utf8') === '{ "schema": 1, "projects": ';
  check('ST-024b', '损坏 state：Bridge 拒绝启动并给出恢复指引，不覆盖历史',
    corruptExit !== 0 && corruptErr.includes('STATE_CORRUPT') && corruptErr.includes('To recover') && stateUntouched,
    `exit=${corruptExit}, STATE_CORRUPT=${corruptErr.includes('STATE_CORRUPT')}, stateUntouched=${stateUntouched}`);

  // ST-024a: stopped Bridge yields explicit browser error, never fake success
  bridge.kill('SIGTERM');
  await sleep(600);
  await uiClick('#refresh');
  await page.waitForTimeout(400);
  const stoppedToast = await page.locator('#toast').innerText();
  check('ST-024a', '停掉 server：UI 明确报错而非模拟成功',
    stoppedToast.length > 0 && /failed to fetch|networkerror|load failed|cannot|错误|失败/i.test(stoppedToast),
    `toast="${stoppedToast}"`);

  const summary = {
    contract: 'ai-test-studio/ats114-win-e2e-ext',
    head: git(ROOT, 'rev-parse', '--short', 'HEAD'),
    timestamp: new Date().toISOString(),
    passed: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    results,
    blocked: [
      'ST-013 物理断网（本机以非回环网络硬阻断仿真的 ST-013a 替代）',
      'ST-014 同 LAN 他机真正跨主机访问（本机以非回环地址拒绝 ST-014a 替代）',
      'ST-020 macOS/Linux 三 OS 实机',
      'ST-021 Next.js npm install + next build（本机缺 apps/studio/node_modules，需在线安装）',
      'ST-032 首次外传范围确认（缺外发路径；UI 预览→确认段已由 ui-e2e.mjs 覆盖）',
    ],
  };
  fs.mkdirSync(EVIDENCE, { recursive: true });
  fs.writeFileSync(path.join(EVIDENCE, 'st-win-e2e-ext.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
  console.log(`RESULT: ${summary.passed} passed / ${summary.failed} failed / ${summary.blocked.length} blocked`);
  process.exitCode = summary.failed === 0 ? 0 : 1;
} catch (e) {
  check('ST-HARNESS-EXT', 'probe completed', false, String(e?.stack || e));
  console.log('RESULT: HARNESS FAILURE');
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  bridge.kill('SIGTERM');
}
