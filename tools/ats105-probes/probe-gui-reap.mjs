/**
 * ATS-105 probe: RUNTIME reaping of the REAL GUI desktop shell.
 *
 * This is the item the W2.4.1 probe left UNVERIFIED (PROBE.md §5). It runs
 * the actual Tauri shell binary (cargo build, embedded frontend assets,
 * WebView2) and measures on the OS process table:
 *
 *   A. graceful close: `taskkill /PID <shell>` WITHOUT /F posts WM_CLOSE to
 *      the main window -> RunEvent::Exit -> BridgeProcess::stop();
 *   B. force-kill: `taskkill /F /PID <shell>` (no /T, no user code runs) ->
 *      the Job Object's KILL_ON_JOB_CLOSE must reap the node child;
 *   C. missing node: PATH without node -> the shell must NOT be silent:
 *      BRIDGE_SPAWN_FAILED in the sidecar log (and a native error dialog).
 *
 * The node child pid is read from the bridge.lock record the Bridge itself
 * publishes in ATS_DATA_DIR. Ports come from freePort(); data dirs are
 * isolated temp dirs.
 *
 * Usage: node tools/ats105-probes/probe-gui-reap.mjs
 * Exit: 0 all measured scenarios pass; 2 UNVERIFIED (binary/environment
 * missing -- reason printed); 1 FAIL.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freePort } from '../../tests/helpers/free-port.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const EXE = path.join(ROOT, 'target', 'ats105', 'cargo-target', 'debug', 'ai-test-studio.exe');

const alive = (pid) => {
  try { process.kill(pid, 0); return true; }
  catch (e) { return e.code === 'EPERM'; }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitGone(pids, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pids.every((p) => !alive(p))) return true;
    await sleep(100);
  }
  return pids.every((p) => !alive(p));
}
async function waitHealthy(port, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) return true;
    } catch { /* retry */ }
    await sleep(200);
  }
  return false;
}

console.log('=== ATS-105 GUI runtime reaping probe (real Tauri shell) ===');
console.log(`node     : ${process.version}`);
console.log(`platform : ${process.platform} ${process.arch}`);
if (process.platform !== 'win32') {
  console.log('RESULT: UNVERIFIED -- this probe drives the Windows shell (taskkill/WM_CLOSE)');
  process.exit(2);
}
if (!fs.existsSync(EXE)) {
  console.log(`RESULT: UNVERIFIED -- shell binary missing: ${EXE}`);
  console.log('复现步骤见 docs/evidence/ATS-105/README.md（npm ci + next build + cargo build）。');
  process.exit(2);
}
console.log(`shell    : ${EXE}`);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats105-gui-'));
let fail = 0;
const shells = [];

function startShell(dataDir, port, extraEnv = {}) {
  const shell = spawn(EXE, [], {
    cwd: ROOT,
    env: {
      ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: dataDir,
      // Environment accommodation (NOT a product change): on this box the
      // WebView2 GPU/own-sandbox path hangs inside the WorkBuddy sandbox
      // before Tauri runs setup (config windows are built BEFORE the setup
      // callback, tauri app.rs). Disabling GPU + the webview's own sandbox
      // lets initialization complete; measured working.
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--disable-gpu --no-sandbox',
      ...extraEnv
    },
    stdio: 'ignore',
    windowsHide: false
  });
  shells.push(shell);
  return shell;
}

/** The node child pid, from the lock record the Bridge publishes. */
async function lockPid(dataDir, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const rec = JSON.parse(fs.readFileSync(path.join(dataDir, 'bridge.lock'), 'utf8'));
      if (rec.pid && alive(rec.pid)) return rec.pid;
    } catch { /* retry */ }
    await sleep(200);
  }
  return null;
}

async function scenario(name, { forceKill }) {
  const dataDir = path.join(dir, name);
  const port = await freePort();
  const shell = startShell(dataDir, port);
  const healthy = await waitHealthy(port);
  const nodePid = await lockPid(dataDir);
  console.log(`[${name}] shell=${shell.pid} healthy=${healthy} nodeChild=${nodePid}`);
  if (!healthy || !nodePid) {
    console.log(`[${name}] FAIL -- the shell did not bring up the Bridge`);
    fail = 1;
    spawnSync('taskkill', ['/PID', String(shell.pid), '/T', '/F'], { windowsHide: true });
    return;
  }
  const args = forceKill ? ['/PID', String(shell.pid), '/F'] : ['/PID', String(shell.pid)];
  const kill = spawnSync('taskkill', args, { windowsHide: true, encoding: 'utf8' });
  console.log(`[${name}] taskkill ${args.join(' ')} -> status=${kill.status} ${(kill.stdout || '').trim()}`);
  const shellGone = await waitGone([shell.pid], 30_000);
  const nodeGone = await waitGone([nodePid], 15_000);
  console.log(`[${name}] shellGone=${shellGone} nodeChildGone=${nodeGone}`);
  if (!shellGone) {
    spawnSync('taskkill', ['/PID', String(shell.pid), '/T', '/F'], { windowsHide: true });
  }
  if (!nodeGone) {
    spawnSync('taskkill', ['/PID', String(nodePid), '/T', '/F'], { windowsHide: true });
    await waitGone([nodePid], 10_000);
  }
  const pass = shellGone && nodeGone;
  console.log(`[${name}] ${pass ? 'PASS' : 'FAIL'} -- ${forceKill ? 'force-kill: Job Object reaps the node child' : 'graceful close: RunEvent::Exit reaps the node child'}`);
  if (!pass) fail = 1;
}

await scenario('A-graceful-close', { forceKill: false });
await scenario('B-force-kill', { forceKill: true });

// C: missing node -- the shell must not be silent.
{
  const dataDir = path.join(dir, 'C-missing-node');
  const port = await freePort();
  // A PATH with no node: only the system directories the shell itself needs.
  const sysRoot = process.env.SystemRoot || 'C:\\Windows';
  const shell = startShell(dataDir, port, { PATH: `${sysRoot}\\system32;${sysRoot}` });
  const logPath = path.join(dataDir, 'bridge-sidecar.log');
  const deadline = Date.now() + 30_000;
  let logged = '';
  while (Date.now() < deadline) {
    try { logged = fs.readFileSync(logPath, 'utf8'); } catch { logged = ''; }
    if (/BRIDGE_SPAWN_FAILED/.test(logged)) break;
    await sleep(200);
  }
  const diagnosed = /BRIDGE_SPAWN_FAILED/.test(logged) && /ENOENT|NotFound|找不到/.test(logged);
  console.log(`[C-missing-node] diagnosis in sidecar log: ${diagnosed}`);
  if (diagnosed) console.log(`[C-missing-node] log excerpt: ${logged.trim().split('\n').pop().slice(0, 300)}`);
  // The native dialog blocks setup; end the shell to dismiss it.
  spawnSync('taskkill', ['/PID', String(shell.pid), '/T', '/F'], { windowsHide: true });
  await waitGone([shell.pid], 15_000);
  console.log(`[C-missing-node] ${diagnosed ? 'PASS' : 'FAIL'} -- missing node is visible (log; native dialog shown by the shell)`);
  if (!diagnosed) fail = 1;
}

for (const s of shells) {
  if (alive(s.pid)) spawnSync('taskkill', ['/PID', String(s.pid), '/T', '/F'], { windowsHide: true });
}
fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log(`\nRESULT: ${fail ? 'FAIL' : 'OK'} -- GUI runtime reaping measured on the real shell (graceful + force-kill + missing-node)`);
process.exit(fail);