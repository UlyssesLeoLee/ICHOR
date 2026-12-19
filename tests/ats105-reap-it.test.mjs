/**
 * ATS-105 -- runtime reaping harness: the "desktop shell" analogue.
 *
 * The probe's unverified item E (runtime reaping) is exercised here WITHOUT
 * the GUI: a parent process isomorphic to src-tauri/src/lib.rs (it starts
 * the node child through the SidecarManager and holds the watchdog pipe)
 * ends in three ways, and the test asserts on the OS process table that
 * the child AND the grandchild are gone:
 *
 *   stop        -- graceful: manager.stop() (the RunEvent::Exit analogue);
 *   exit        -- process.exit(0) with NO cleanup (the std::process::exit
 *                  analogue: no destructors run);
 *   force-kill  -- `taskkill /F /PID <parent>` WITHOUT /T: the parent alone
 *                  dies; only the child-side watchdog can reap the tree.
 *
 * This is a REAL runtime measurement (pid liveness via the OS), not static
 * analysis. The full GUI shell remains a separate, honestly-recorded
 * unverified item (see docs/evidence/ATS-105/README.md).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const probes = path.join(root, 'tools', 'ats105-probes');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats105-reap-'));

const alive = (pid) => {
  try { process.kill(pid, 0); return true; }
  catch (e) { return e.code === 'EPERM'; }
};

async function waitGone(pids, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pids.every((p) => !alive(p))) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return pids.every((p) => !alive(p));
}

function killTreePid(pid) {
  if (process.platform === 'win32') {
    // The killer's OWN error must be checked (ATS-102 pitfall).
    const r = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
    if (r.error) throw r.error;
  } else {
    try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
  }
}

/** Run one scenario; returns {parent, childPid, grandchildPid, reaped}. */
async function scenario(mode, { forceKillParent = false, sidecarUrl = null } = {}) {
  const tag = `${mode}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const readyFile = path.join(dir, `${tag}.ready.json`);
  const logFile = path.join(dir, `${tag}.log`);
  const parent = spawn(process.execPath, [
    path.join(probes, 'reap-parent.mjs'),
    mode, readyFile, path.join(probes, 'reap-child.mjs'), logFile
  ], {
    cwd: root,
    env: { ...process.env, ...(sidecarUrl ? { ATS105_SIDECAR_URL: sidecarUrl } : {}) },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });
  const out = { stdout: '', stderr: '' };
  parent.stdout.on('data', (d) => { out.stdout += d; });
  parent.stderr.on('data', (d) => { out.stderr += d; });
  const parentExit = new Promise((resolve) => parent.once('exit', (code, signal) => resolve({ code, signal })));

  // Wait for the child to report its tree.
  const deadline = Date.now() + 30_000;
  while (!fs.existsSync(readyFile) && alive(parent.pid)) {
    if (Date.now() > deadline) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  if (!fs.existsSync(readyFile)) {
    killTreePid(parent.pid);
    throw new Error(`scenario ${mode}: child never became ready: ${out.stderr}`);
  }
  const { childPid, grandchildPid, watchdogArmed } = JSON.parse(fs.readFileSync(readyFile, 'utf8'));
  assert.ok(alive(childPid), 'the child must be alive before the parent ends');
  assert.ok(alive(grandchildPid), 'the grandchild must be alive before the parent ends');

  if (forceKillParent) {
    // /F without /T: ONLY the parent dies. No user code runs in it.
    const r = spawnSync('taskkill', ['/PID', String(parent.pid), '/F'], { windowsHide: true });
    if (r.error) throw r.error;
  }
  await parentExit;
  assert.equal(alive(parent.pid), false, 'the parent must be gone');
  const reaped = await waitGone([childPid, grandchildPid], 15_000);
  if (!reaped) {   // leave no orphans behind even on failure
    killTreePid(childPid);
    await waitGone([childPid, grandchildPid], 10_000);
  }
  return { childPid, grandchildPid, reaped, watchdogArmed };
}

test.after(() => {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('IT-105-R1: graceful stop() reaps child AND grandchild', async () => {
  const r = await scenario('stop');
  assert.equal(r.watchdogArmed, true);
  assert.equal(r.reaped, true, `orphans after stop(): ${r.childPid}, ${r.grandchildPid}`);
});

test('IT-105-R2: parent exit WITHOUT cleanup (std::process::exit analogue) still reaps the tree', async () => {
  const r = await scenario('exit');
  assert.equal(r.reaped, true, `orphans after bare parent exit: ${r.childPid}, ${r.grandchildPid}`);
});

test('IT-105-R3: parent FORCE-KILLED (taskkill /F, no /T) still reaps the tree via the watchdog', async () => {
  const r = await scenario('hang', { forceKillParent: true });
  assert.equal(r.reaped, true, `orphans after force-kill: ${r.childPid}, ${r.grandchildPid}`);
});