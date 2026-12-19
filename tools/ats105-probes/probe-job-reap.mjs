/**
 * ATS-105 probe: runtime measurement of the Job Object reaping net.
 *
 * Compiles the standalone Rust harness (rustc only -- no cargo, no tauri
 * crate tree) and measures BOTH paths on the OS process table:
 *
 *   A. harness exits via std::process::exit(0) (no destructors);
 *   B. harness is FORCE-KILLED with taskkill /F /PID <pid> (no /T, no user
 *      code runs in it).
 *
 * In both cases the node child AND grandchild must be reaped by the OS
 * closing the kill-on-close job handle. The child is DETACHED_PROCESS, so
 * console-close semantics cannot mask the job's effect.
 *
 * Usage: node tools/ats105-probes/probe-job-reap.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const HARNESS_RS = path.join(ROOT, 'tools', 'ats105-probes', 'job-forcekill-harness.rs');
// A FRESH output directory per run: a fixed exe path can be locked by a
// leftover process or AV scan and make the linker fail with LNK1104.
const OUT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ats105-job-build-'));
const HARNESS_EXE = path.join(OUT_DIR, 'job-forcekill-harness.exe');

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

console.log('=== ATS-105 Job Object reaping probe ===');
console.log(`node     : ${process.version}`);
console.log(`platform : ${process.platform} ${process.arch}`);
if (process.platform !== 'win32') {
  console.log('RESULT: UNVERIFIED -- the Job Object harness is Windows-only (POSIX 走进程组 kill + 看门狗，见 tests/ats105-reap-it.test.mjs)');
  process.exit(2);
}

const build = spawnSync('rustc', ['--edition', '2021', '-O', HARNESS_RS, '-o', HARNESS_EXE], {
  encoding: 'utf8', windowsHide: true
});
if (build.error || build.status !== 0) {
  console.log(`RESULT: UNVERIFIED -- rustc unavailable or build failed: ${build.error?.code || build.stderr}`);
  fs.rmSync(OUT_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  process.exit(2);
}
console.log(`rustc    : ${spawnSync('rustc', ['--version'], { encoding: 'utf8' }).stdout.trim()}`);
console.log('harness built (no cargo, no tauri crate tree)');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats105-job-'));
let fail = 0;

async function scenario(name, { forceKill, mode = null, expectReaped = true }) {
  const readyFile = path.join(dir, `${name}.ready.json`);
  const harness = spawn(HARNESS_EXE, [mode || (forceKill ? 'hang' : 'exit'), readyFile], {
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
  });
  let stderr = '';
  harness.stderr.on('data', (d) => { stderr += d; });
  const harnessExit = new Promise((resolve) => harness.once('exit', (code, signal) => resolve({ code, signal })));
  const deadline = Date.now() + 30_000;
  while (!fs.existsSync(readyFile) && alive(harness.pid)) {
    if (Date.now() > deadline) break;
    await sleep(50);
  }
  if (!fs.existsSync(readyFile)) {
    console.log(`[${name}] FAIL -- harness never became ready: ${stderr}`);
    fail = 1;
    spawnSync('taskkill', ['/PID', String(harness.pid), '/T', '/F'], { windowsHide: true });
    return;
  }
  const { childPid, grandchildPid } = JSON.parse(fs.readFileSync(readyFile, 'utf8'));
  console.log(`[${name}] harness=${harness.pid} child=${childPid} grandchild=${grandchildPid}`);
  if (forceKill) {
    const kill = spawnSync('taskkill', ['/PID', String(harness.pid), '/F'], { windowsHide: true });
    if (kill.error) throw kill.error;
  }
  const exit = await harnessExit;
  console.log(`[${name}] harness ended: exit=${exit.code} signal=${exit.signal}`);
  if (!expectReaped) {
    // Negative control: WITHOUT the job the tree must SURVIVE the kill --
    // otherwise some environmental effect (console semantics) is masking
    // the job and scenarios A/B would prove nothing.
    await sleep(5000);
    const survived = alive(childPid) && alive(grandchildPid);
    console.log(`[${name}] ${survived ? 'PASS' : 'FAIL'} -- no-job control: child+grandchild survived (no environmental masking): ${survived}`);
    if (!survived) fail = 1;
    spawnSync('taskkill', ['/PID', String(childPid), '/T', '/F'], { windowsHide: true });
    await waitGone([childPid, grandchildPid], 10_000);
    return;
  }
  const reaped = await waitGone([childPid, grandchildPid], 15_000);
  console.log(`[${name}] ${reaped ? 'PASS' : 'FAIL'} -- child+grandchild reaped by job close: ${reaped}`);
  if (!reaped) {
    fail = 1;
    spawnSync('taskkill', ['/PID', String(childPid), '/T', '/F'], { windowsHide: true });
    await waitGone([childPid, grandchildPid], 10_000);
  }
}

await scenario('A-exit-no-destructors', { forceKill: false });
await scenario('B-force-kill', { forceKill: true });
await scenario('C-no-job-control', { forceKill: true, mode: 'hang-nojob', expectReaped: false });

fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
fs.rmSync(OUT_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log(`\nRESULT: ${fail ? 'FAIL' : 'OK'} -- Job Object kill-on-close reaps the tree on both paths (runtime measured)`);
process.exit(fail);