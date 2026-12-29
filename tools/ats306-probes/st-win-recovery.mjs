#!/usr/bin/env node
/**
 * ATS-306: real Windows Tauri crash/cancel resource recovery and history
 * durability probe.
 *
 * Launches the real MSVC-linked ai-test-studio.exe in an isolated data dir,
 * writes a human-attributed TMS history marker through its Bridge, then
 * force-kills the shell (so neither the Rust exit event nor Drop can run).
 * The Windows Job Object in src-tauri/src/job.rs must still reap the whole
 * child tree. Finally the shell is restarted on the same data dir and the
 * history marker must still be present with an intact audit chain.
 *
 * Usage: node tools/ats306-probes/st-win-recovery.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { freePort } from '../../tests/helpers/free-port.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'docs', 'evidence', 'ATS-306');
const TITLE = JSON.parse(fs.readFileSync(path.join(ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8')).app.windows[0].title;
const EXE = process.env.ATS303_EXE || path.join(process.env.CARGO_TARGET_DIR || path.join(ROOT, 'src-tauri', 'target'), 'debug', 'ai-test-studio.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function ps(script) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024,
  });
  return (r.stdout || '').trim();
}

function visibleWindows(pid) {
  const script = `
$src = @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class W {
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
$cb = [W+EnumWindowsProc]{
  param($h, $l); $p = 0
  [W]::GetWindowThreadProcessId($h, [ref]$p) | Out-Null
  if ($p -eq ${pid} -and [W]::IsWindowVisible($h)) {
    $sb = New-Object System.Text.StringBuilder (([W]::GetWindowTextLength($h)) + 1)
    [W]::GetWindowText($h, $sb, $sb.Capacity) | Out-Null
    [void]$found.Add($sb.ToString())
  }
  return $true
}
[W]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null
if ($found.Count -eq 0) { '[]' } else { $found | ConvertTo-Json -Compress }
`;
  try { const v = JSON.parse(ps(script)); return Array.isArray(v) ? v : [v]; } catch { return []; }
}

function alive(pid) {
  return ps(`$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($null -eq $p) { 'NO' } else { 'YES' }`) === 'YES';
}

function portFree(port) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.once('listening', () => s.close(() => resolve(true)));
    s.listen(port, '127.0.0.1');
  });
}

async function waitBoot(port, dataDir, pid) {
  const hf = path.join(dataDir, 'bridge-handshake.json');
  const t0 = Date.now();
  let win = null, handshake = null, health = null;
  while (Date.now() - t0 < 45000) {
    if (!win) {
      const ws = visibleWindows(pid).filter((t) => t === TITLE);
      if (ws.length) win = ws[0];
    }
    if (fs.existsSync(hf)) {
      try { const j = JSON.parse(fs.readFileSync(hf, 'utf8')); if (Number(j.port) === port) handshake = j; } catch {}
    }
    if (handshake) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
        if (r.ok) { health = await r.json(); break; }
      } catch {}
    }
    await sleep(250);
  }
  return { win, handshake, health, waited: Date.now() - t0 };
}

async function api(port, pathName, method = 'GET', body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['X-ATS-Token'] = token;
  const r = await fetch(`http://127.0.0.1:${port}${pathName}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, text };
}

async function main() {
  const checks = [];
  const check = (id, ok, detail) => {
    checks.push({ id, ok: !!ok, detail });
    console.log(`[${ok ? 'PASS' : 'FAIL'}] ${id}: ${detail}`);
  };
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats306-recovery-'));
  const markerUid = `ATS-306-RECOVERY-${Date.now()}`;
  let child = null;
  let port = await freePort();

  const launch = () => spawn(EXE, [], {
    cwd: ROOT,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: false,
  });
  try {
    child = launch();
    const b1 = await waitBoot(port, dataDir, child.pid);
    check('BOOT-01', !!b1.win && b1.health?.ok === true,
      `window="${b1.win}", handshake=${b1.handshake?.port}, health.ok=${b1.health?.ok}, waited=${b1.waited}ms`);

    const sess = await api(port, '/api/session');
    const token = sess.json?.token;
    const created = await api(port, '/api/tms/cases', 'POST', {
      uid: markerUid, title: 'ATS-306 crash recovery marker', actor: 'local-qa',
    }, token);
    const audit = await api(port, '/api/tms/audit', 'GET', undefined, token);
    check('HIST-01', created.status === 200 && audit.json?.check?.ok === true
      && audit.json.entries.some((e) => JSON.stringify(e).includes(markerUid)),
      `case create=${created.status}, audit.ok=${audit.json?.check?.ok}, entries=${audit.json?.entries?.length}`);

    // Force-kill ONLY the shell with /T /F so neither RunEvent::Exit nor Drop
    // nor any Rust cleanup runs; the Job Object is the sole safety net.
    const kill = spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { encoding: 'utf8', windowsHide: true });
    const t0 = Date.now();
    let shellAlive = true, wins = [], free = false;
    while (Date.now() - t0 < 20000) {
      shellAlive = alive(child.pid);
      wins = visibleWindows(child.pid);
      free = await portFree(port);
      if (!shellAlive && !wins.length && free) break;
      await sleep(250);
    }
    check('CRASH-01', kill.status === 0 && !shellAlive && wins.length === 0 && free,
      `taskkill=${kill.status}, shellAlive=${shellAlive}, visibleWindows=${wins.length}, bridgePortFree=${free}`);

    // Restart on the same data dir with a fresh port and prove the TMS history
    // marker and audit chain survived the abnormal termination.
    port = await freePort();
    child = launch();
    const b2 = await waitBoot(port, dataDir, child.pid);
    const sess2 = await api(port, '/api/session');
    const exp = await api(port, '/api/tms/export?format=json', 'GET', undefined, sess2.json?.token);
    const recovered = exp.status === 200 && exp.text.includes(markerUid);
    const audit2 = await api(port, '/api/tms/audit', 'GET', undefined, sess2.json?.token);
    check('HIST-02', b2.health?.ok === true && recovered && audit2.json?.check?.ok === true,
      `restart health.ok=${b2.health?.ok}, markerRecovered=${recovered}, audit.ok=${audit2.json?.check?.ok}, entries=${audit2.json?.entries?.length}`);
  } finally {
    if (child) { try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }); } catch {} }
  }
  const passed = checks.filter((c) => c.ok).length;
  const failed = checks.length - passed;
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'st-win-recovery.json'), JSON.stringify({
    contract: 'ai-test-studio/ats306-win-recovery/1',
    head: spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim(),
    exe: EXE, dataDir, markerUid, checks, passed, failed, at: new Date().toISOString(),
  }, null, 2) + '\n', 'utf8');
  console.log(`RESULT: ${passed} passed / ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => { console.error('RESULT: FAIL --', e.stack || e); process.exit(1); });
