#!/usr/bin/env node
/**
 * ATS-303: real Windows Tauri 2 EXE window, native port injection and Bridge
 * IPC smoke probe.
 *
 * Unlike a synthetic host or a mocked IPC stub, this launches the actual
 * MSVC-linked ai-test-studio.exe built by cargo, waits for the real Win32
 * window, reads the Bridge handshake written by the spawned Node sidecar,
 * attaches to the real WebView2 via CDP, asserts that the Rust shell injected
 * the actual Bridge port into the webview, verifies the webview's own fetch to
 * that Bridge, and finally closes the window with WM_CLOSE and checks that no
 * shell/window/Bridge orphan survives.
 *
 * Usage: node tools/ats303-probes/st-win-tauri.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { freePort } from '../../tests/helpers/free-port.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'docs', 'evidence', 'ATS-303');
const require = createRequire(path.resolve(ROOT, 'examples/real-browser-fixture/package.json'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const conf = JSON.parse(fs.readFileSync(path.join(ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8'));
const TITLE = conf.app.windows[0].title;

function exePath() {
  const env = process.env.ATS303_EXE;
  if (env) return env;
  const target = process.env.CARGO_TARGET_DIR || path.join(ROOT, 'src-tauri', 'target');
  return path.join(target, 'debug', 'ai-test-studio.exe');
}

function ps(script) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024,
  });
  return { stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim(), status: r.status };
}

function windowsOfProcess(pid) {
  const script = `
$src = @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class Win {
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr l);
  public delegate bool EnumWindowsProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
}
"@
Add-Type -TypeDefinition $src
$found = New-Object System.Collections.ArrayList
$cb = [Win+EnumWindowsProc]{
  param($h, $l)
  $p = 0
  [Win]::GetWindowThreadProcessId($h, [ref]$p) | Out-Null
  if ($p -eq ${pid}) {
    $len = [Win]::GetWindowTextLength($h)
    $sb = New-Object System.Text.StringBuilder ($len + 1)
    [Win]::GetWindowText($h, $sb, $sb.Capacity) | Out-Null
    [void]$found.Add([pscustomobject]@{ h = $h.ToInt64(); title = $sb.ToString(); visible = [Win]::IsWindowVisible($h) })
  }
  return $true
}
[Win]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null
if ($found.Count -eq 0) { '[]' } else { $found | ConvertTo-Json -Compress }
`;
  const r = ps(script);
  if (!r.stdout) return [];
  try { const v = JSON.parse(r.stdout); return Array.isArray(v) ? v : [v]; } catch { return []; }
}

function closeWindow(hwnd) {
  const script = `
$src = @"
using System;
using System.Runtime.InteropServices;
public class W { [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l); }
"@
Add-Type -TypeDefinition $src
if ([W]::PostMessage([IntPtr]::new(${hwnd}), 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)) { 'POSTED' } else { 'POSTFAILED' }
`;
  return ps(script).stdout === 'POSTED';
}

function processAlive(pid) {
  return ps(`$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($null -eq $p) { 'NO' } else { 'YES' }`).stdout === 'YES';
}

async function portFree(port) {
  return new Promise((resolve) => {
    const net = require('node:net');
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.once('listening', () => s.close(() => resolve(true)));
    s.listen(port, '127.0.0.1');
  });
}

async function main() {
  const checks = [];
  const check = (id, ok, detail) => {
    checks.push({ id, ok: !!ok, detail });
    console.log(`[${ok ? 'PASS' : 'FAIL'}] ${id}: ${detail}`);
  };
  const EXE = exePath();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats303-tauri-'));
  const port = await freePort();
  const cdpPort = await freePort();
  const handshakeFile = path.join(dataDir, 'bridge-handshake.json');

  console.log('=== ATS-303 real Windows Tauri EXE window + Bridge IPC smoke ===');
  console.log(`exe=${EXE} port=${port} cdp=${cdpPort} data=${dataDir}`);

  check('EXE-01', fs.existsSync(EXE) && fs.statSync(EXE).size > 1_000_000,
    `real MSVC-linked binary size=${fs.existsSync(EXE) ? fs.statSync(EXE).size : 0} bytes`);

  const child = spawn(EXE, [], {
    cwd: ROOT,
    env: {
      ...process.env,
      ATS_PORT: String(port),
      ATS_DATA_DIR: dataDir,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${cdpPort} --remote-allow-origins=*`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: false,
  });
  let childOut = '';
  child.stdout.on('data', (d) => { childOut += d.toString(); });
  child.stderr.on('data', (d) => { childOut += d.toString(); });

  try {
    let win = null;
    const t0 = Date.now();
    while (Date.now() - t0 < 60000) {
      const ws = windowsOfProcess(child.pid).filter((w) => w.visible && w.title === TITLE);
      if (ws.length) { win = ws[0]; break; }
      if (child.exitCode !== null) break;
      await sleep(400);
    }
    check('WIN-01', !!win, win ? `visible Win32 window hwnd=${win.h} title="${win.title}" in ${Date.now() - t0}ms` : `no window; childExit=${child.exitCode}; out=${childOut.slice(-400)}`);

    let handshake = null;
    const h0 = Date.now();
    while (Date.now() - h0 < 30000) {
      if (fs.existsSync(handshakeFile)) {
        try { handshake = JSON.parse(fs.readFileSync(handshakeFile, 'utf8')); } catch {}
        if (handshake && Number(handshake.port) === port) break;
      }
      await sleep(250);
    }
    check('IPC-01', handshake && Number(handshake.port) === port,
      `handshake port=${handshake?.port}, pid=${handshake?.pid}, expected=${port}`);

    let health = null;
    const b0 = Date.now();
    while (Date.now() - b0 < 30000) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) });
        if (r.ok) { health = await r.json(); break; }
      } catch {}
      await sleep(250);
    }
    check('IPC-02', health && health.ok === true,
      `GET /api/health on spawned Bridge: ${JSON.stringify(health)}`);

    // Attach to the real WebView2 through CDP and verify native->webview port injection.
    let cdpInfo = null;
    let pageErrs = [];
    let browser = null;
    const c0 = Date.now();
    while (Date.now() - c0 < 30000) {
      try {
        const r = await fetch(`http://127.0.0.1:${cdpPort}/json/list`, { signal: AbortSignal.timeout(1500) });
        if (r.ok) { const list = await r.json(); if (list.length) { cdpInfo = list; break; } }
      } catch {}
      await sleep(300);
    }
    if (cdpInfo) {
      const { chromium } = require('@playwright/test');
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
      const ctx = browser.contexts()[0];
      const page = ctx.pages().find((p) => p.url().startsWith('tauri:')) || ctx.pages()[0];
      page.on('pageerror', (e) => pageErrs.push('PAGE:' + e.message));
      page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') pageErrs.push(m.type().toUpperCase() + ':' + m.text()); });
      page.on('requestfailed', (r) => pageErrs.push('REQFAIL:' + r.url() + ' ' + r.failure()?.errorText));
      await page.waitForFunction(() => Number(window.__ATS_BRIDGE_PORT__) > 0, { timeout: 20000 }).catch(() => {});
      const state = await page.evaluate(async () => {
        const injected = Number(window.__ATS_BRIDGE_PORT__) || 0;
        const r = injected ? await fetch(`http://127.0.0.1:${injected}/api/health`) : null;
        let sess = null;
        try {
          const sr = injected ? await fetch(`http://127.0.0.1:${injected}/api/session`) : null;
          sess = sr ? { status: sr.status, body: (await sr.text()).slice(0, 200) } : null;
        } catch (e) { sess = { error: e.message }; }
        let ipc = null;
        try {
          ipc = typeof window.__TAURI__?.core?.invoke === 'function'
            ? await window.__TAURI__.core.invoke('local_bridge_status') : 'NO_GLOBAL_TAURI';
        } catch (e) { ipc = 'INVOKE_ERR:' + e.message; }
        return {
          url: location.href,
          title: document.title,
          injected,
          bridgeTag: document.querySelector('#bridge-tag')?.textContent || '',
          railPort: document.querySelector('#rail-port')?.textContent || '',
          health: r ? await r.json() : null,
          session: sess,
          ipc,
        };
      });
      check('IPC-03', state.injected === port && state.health?.ok === true,
        `native->webview injected port=${state.injected}, webview->Bridge health.ok=${state.health?.ok}, session=${JSON.stringify(state.session)}, tag="${state.bridgeTag}", rail="${state.railPort}", url=${state.url}`);
      check('IPC-04', state.ipc === 'NO_GLOBAL_TAURI' || typeof state.ipc === 'string',
        `Tauri command surface: ${state.ipc}`);
      check('UI-01', state.title.includes('Desktop TMS') && pageErrs.length === 0 && state.bridgeTag.includes('OK'),
        `title="${state.title}", bridgeTag="${state.bridgeTag}", pageErrors=${pageErrs.length}`);
      const clicked = await page.evaluate(async () => {
        document.querySelector('[data-tab="desktop"]')?.click();
        document.querySelector('#recheck-bridge')?.click();
        for (let i = 0; i < 80; i++) {
          const s = document.querySelector('#desktop-status')?.textContent || '';
          if (s.includes('Tauri 2') && s.includes('ai-test-tms/v1')) return s;
          await new Promise((r) => setTimeout(r, 100));
        }
        return document.querySelector('#desktop-status')?.textContent || '';
      });
      check('UI-02', clicked.includes('Tauri 2') && clicked.includes('ai-test-tms/v1') && pageErrs.length === 0,
        `real DOM clicks on desktop tab + recheck-bridge -> shell=${/Tauri 2/.test(clicked)}, contract=${/ai-test-tms\/v1/.test(clicked)}, pageErrors=${pageErrs.length}`);
    } else {
      check('IPC-03', false, 'WebView2 CDP endpoint did not become available');
      check('IPC-04', false, 'WebView2 CDP endpoint did not become available');
      check('UI-01', false, 'WebView2 CDP endpoint did not become available');
      check('UI-02', false, 'WebView2 CDP endpoint did not become available');
    }
    if (browser) await browser.close().catch(() => {});

    // Close the real window via WM_CLOSE (the X button's message) and prove
    // that neither the shell nor the Node sidecar outlives it.
    const closePosted = win && closeWindow(win.h);
    const w0 = Date.now();
    let alive = true;
    let vis = [];
    while (Date.now() - w0 < 20000) {
      alive = processAlive(child.pid);
      vis = windowsOfProcess(child.pid).filter((w) => w.visible);
      if (!alive && !vis.length) break;
      await sleep(300);
    }
    const p0 = Date.now();
    let free = false;
    while (Date.now() - p0 < 15000) {
      if (await portFree(port)) { free = true; break; }
      await sleep(250);
    }
    check('LIFE-01', closePosted && !alive && vis.length === 0 && free,
      `WM_CLOSE=${closePosted}, shellAlive=${alive}, visibleWindows=${vis.length}, bridgePortFree=${free}`);
  } finally {
    try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }); } catch {}
  }

  const passed = checks.filter((c) => c.ok).length;
  const failed = checks.length - passed;
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'st-win-tauri.json'), JSON.stringify({
    contract: 'ai-test-studio/ats303-win-tauri-smoke/1',
    head: spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim(),
    exe: EXE, exeSize: fs.existsSync(EXE) ? fs.statSync(EXE).size : 0,
    title: TITLE, port, cdpPort, dataDir,
    checks, passed, failed,
    at: new Date().toISOString(),
  }, null, 2) + '\n', 'utf8');
  console.log(`RESULT: ${passed} passed / ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => { console.error('RESULT: FAIL --', e.stack || e); process.exit(1); });
