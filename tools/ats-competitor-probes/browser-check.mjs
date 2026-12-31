#!/usr/bin/env node
/**
 * Real-browser verification of the competitor-derived analytics UI.
 *
 * The Bridge enforces Host/Origin against its own bound port, while the Tauri
 * shell serves `apps/studio/desktop` on tauri://localhost. To reproduce that
 * topology offline without Tauri packaging, this probe runs a same-origin
 * reverse proxy: static files come from apps/studio/desktop and /api/* is
 * forwarded to the real Bridge with Host rewritten to its bound port.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import { freePort } from '../../tests/helpers/free-port.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const DESKTOP = path.join(ROOT, 'apps/studio/desktop');
const OUT = path.join(ROOT, 'docs/evidence/COMPETITOR-FEATURES/UI-CHECK.json');
const MIME = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats-comp-ui-'));
const bridgePort = await freePort();
const proxyPort = await freePort();
const cp = spawn(process.execPath, ['server/index.mjs'], {
  cwd: ROOT,
  env: { ...process.env, ATS_PORT: String(bridgePort), ATS_DATA_DIR: path.join(dataDir, 'state') },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let bridgeErr = '';
cp.stderr.on('data', d => { bridgeErr += d.toString(); });

async function waitBridge() {
  for (let i = 0; i < 300; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${bridgePort}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) return await r.json();
    } catch { /* retry */ }
    await new Promise(r => setTimeout(r, 50));
  }
  throw new Error('bridge did not boot: ' + bridgeErr.slice(-600));
}
const proxy = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${proxyPort}`);
  if (u.pathname.startsWith('/api/')) {
    const headers = { ...req.headers, host: `127.0.0.1:${bridgePort}` };
    delete headers.origin;
    const upstream = await fetch(`http://127.0.0.1:${bridgePort}${u.pathname}${u.search}`, {
      method: req.method, headers,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.from(await new Promise((resolve) => {
        const chunks = []; req.on('data', c => chunks.push(c)); req.on('end', () => resolve(Buffer.concat(chunks)));
      })),
    });
    res.writeHead(upstream.status, { 'Content-Type': upstream.headers.get('content-type') || 'application/json' });
    res.end(Buffer.from(await upstream.arrayBuffer()));
    return;
  }
  const rel = u.pathname === '/' ? '/index.html' : u.pathname;
  const file = path.resolve(DESKTOP, '.' + rel);
  if (!file.startsWith(DESKTOP + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404); res.end('not found'); return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => proxy.listen(proxyPort, '127.0.0.1', r));
let browser;
try {
  const health = await waitBridge();
  const sess = await (await fetch(`http://127.0.0.1:${bridgePort}/api/session`)).json();
  const api = async (p, method = 'GET', body) => {
    const r = await fetch(`http://127.0.0.1:${bridgePort}${p}`, {
      method, headers: { 'X-ATS-Token': sess.token, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(`${p}: ${j.error}`);
    return j;
  };
  const H = { actor: 'alice-qa', timestamp: '2026-12-30T00:00:00.000Z' };
  // Register a real local project with requirements so the UI gap panel is
  // exercised against actual requirements, not an empty state.
  const fixture = path.join(dataDir, 'fixture-project');
  fs.mkdirSync(path.join(fixture, '.aitest'), { recursive: true });
  fs.writeFileSync(path.join(fixture, '.aitest', 'requirements.json'),
    JSON.stringify([{ uid: 'REQ-UI', title: '界面回归' }, { uid: 'REQ-GAP', title: '未覆盖需求' }], null, 2), 'utf8');
  fs.writeFileSync(path.join(fixture, 'package.json'), JSON.stringify({ name: 'ui-gap-fixture', private: true }, null, 2), 'utf8');
  fs.writeFileSync(path.join(fixture, 'playwright.config.mjs'), 'export default { testDir: "./tests" };\n', 'utf8');
  const runGit = (args) => {
    const r = spawn('git', args, { cwd: fixture, stdio: 'ignore' });
    return new Promise(resolve => r.on('exit', resolve));
  };
  await runGit(['init', '-q']);
  await runGit(['-c', 'user.name=alice-qa', '-c', 'user.email=alice@example.local', 'add', '.']);
  await runGit(['-c', 'user.name=alice-qa', '-c', 'user.email=alice@example.local', 'commit', '-qm', 'fixture']);
  const registered = await api('/api/projects', 'POST', { path: fixture });
  for (const uid of ['ui_a', 'ui_b']) {
    await api('/api/tms/cases', 'POST', { ...H, uid, title: uid, priority: 'P0', severity: 'critical', refs: ['REQ-UI'], reviewStatus: 'approved', reviewer: 'bob-qa', approvedBy: 'carol-qa' });
  }
  const p1 = await api('/api/tms/plans', 'POST', { ...H, name: '基线运行', caseUids: ['ui_a', 'ui_b'] });
  const p2 = await api('/api/tms/plans', 'POST', { ...H, name: '回归运行', caseUids: ['ui_a', 'ui_b'] });
  await api(`/api/tms/plans/${p1.id}/results`, 'POST', { ...H, uid: 'ui_a', status: 'passed' });
  await api(`/api/tms/plans/${p1.id}/results`, 'POST', { ...H, uid: 'ui_b', status: 'passed' });
  await api(`/api/tms/plans/${p2.id}/results`, 'POST', { ...H, uid: 'ui_a', status: 'failed', error: 'ui boom' });
  await api(`/api/tms/plans/${p2.id}/results`, 'POST', { ...H, uid: 'ui_b', status: 'passed' });

  const pwDir = path.join(os.homedir(), 'AppData/Local/ms-playwright');
  const shells = fs.existsSync(pwDir)
    ? fs.readdirSync(pwDir).filter(d => d.startsWith('chromium_headless_shell-')).sort().reverse()
    : [];
  const executablePath = shells.length
    ? path.join(pwDir, shells[0], 'chrome-headless-shell-win64/chrome-headless-shell.exe') : undefined;
  browser = await chromium.launch({
    headless: true,
    ...(executablePath && fs.existsSync(executablePath) ? { executablePath } : {}),
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push('PAGE:' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('CONSOLE:' + m.text()); });
  // No ?bridgePort=: the page uses same-origin relative API calls through the
  // proxy, mirroring the Tauri shell's same-origin CSP topology.
  await page.goto(`http://127.0.0.1:${proxyPort}/index.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#bridge-tag')?.textContent?.includes('OK'), { timeout: 20000 });
  await page.fill('#actor', H.actor);
  await page.selectOption('#project', registered.project.id);
  await page.click('[data-tab="analytics"]');
  await page.waitForSelector('#tab-analytics:not(.hide)', { timeout: 5000 });
  await page.waitForFunction(() => document.querySelector('#gaps-box')?.textContent?.includes('缺口 2'), { timeout: 10000 });
  await page.selectOption('#cmp-from', p1.id);
  await page.selectOption('#cmp-to', p2.id);
  await page.click('#do-compare');
  await page.waitForFunction(() => document.querySelector('#cmp-result')?.textContent?.includes('回归 1'), { timeout: 10000 });
  const cmpText = await page.textContent('#cmp-result');
  const flakyText = await page.textContent('#flaky-box');
  const gapsText = await page.textContent('#gaps-box');
  await page.waitForFunction(() => document.querySelector('#priority-box')?.querySelector('table'), { timeout: 10000 });
  const priorityText = await page.textContent('#priority-box');
  await page.selectOption('#rerun-anchor', p2.id);
  await page.fill('#rerun-group', 'ui-group-1');
  await page.click('#do-rerun');
  await page.waitForFunction(() => document.querySelector('#toast')?.textContent?.includes('人工重跑计划'), { timeout: 10000 });
  const toastText = await page.textContent('#toast');
  const state = await api('/api/tms/state');
  const check = {
    passed: errors.length === 0 && cmpText.includes('回归 1') && toastText.includes('1 例')
      && flakyText.includes('未检测到不稳定用例')
      && gapsText.includes('缺口 2') && gapsText.includes('覆盖 1/2')
      && priorityText.includes('ui_a')
      && state.auditCheck.ok && state.audit.some(a => a.action === 'plan.rerun'),
    healthVersion: health.version,
    bridgePort, proxyPort,
    compare: cmpText.slice(0, 300),
    flaky: flakyText.slice(0, 200),
    gaps: gapsText.slice(0, 200),
    priorityRows: priorityText.includes('ui_a'),
    rerunToast: toastText,
    rerunPlans: state.plans.filter(p => p.name.includes('仅失败用例')).map(p => ({ id: p.id, caseUids: p.caseUids })),
    auditCheck: state.auditCheck,
    pageErrors: errors,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(check, null, 2) + '\n', 'utf8');
  console.log('COMPETITOR UI CHECK:', check.passed ? 'PASS' : 'FAIL',
    `| compare=${cmpText.includes('回归 1')} priority=${check.priorityRows} rerun=${toastText} errors=${errors.length}`);
  if (!check.passed) { console.error(JSON.stringify(check, null, 2)); process.exitCode = 1; }
} finally {
  if (browser) await browser.close().catch(() => {});
  proxy.close();
  cp.kill('SIGTERM');
  fs.rmSync(dataDir, { recursive: true, force: true });
}
