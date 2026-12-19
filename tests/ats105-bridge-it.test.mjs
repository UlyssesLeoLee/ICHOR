/**
 * ATS-105 -- integration tests against the REAL Bridge (server/index.mjs).
 *
 * Two tracks, because index.mjs belongs to another lane and is NOT modified
 * here:
 *   1. regression of the CURRENT Bridge behaviour the probe recorded
 *      (occupied port -> exit 1 + EADDRINUSE; duplicate start ->
 *      BRIDGE_ALREADY_RUNNING; stale-lock takeover after a force-kill);
 *   2. the SidecarManager managing the REAL Bridge: health, log file,
 *      tree-reaping stop(), abnormal-exit diagnosis on a force-kill.
 *
 * Isolation: ATS_DATA_DIR temp dirs + ATS_PORT from freePort(). No port
 * literals anywhere.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { freePort } from './helpers/free-port.mjs';
import { SidecarManager, listenWithDiagnostics } from '../server/sidecar.mjs';

const root = path.resolve(import.meta.dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats105-it-'));
const STARTUP_TIMEOUT_MS = 30_000;

const children = [];
const managers = [];

function spawnBridge({ port, dataDir }) {
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });
  children.push(child);
  const out = { stdout: '', stderr: '' };
  child.stdout.on('data', (d) => { out.stdout += d; });
  child.stderr.on('data', (d) => { out.stderr += d; });
  return { child, out };
}

const exited = (child) => new Promise((resolve) => {
  if (child.exitCode !== null || child.signalCode !== null) return resolve();
  child.once('exit', () => resolve());
});

function killPidTree(pid) {
  if (process.platform === 'win32') {
    const r = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
    if (r.error) throw r.error;
  } else {
    try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
  }
}

async function waitExit(child, timeoutMs) {
  let timer;
  const timedOut = await Promise.race([
    exited(child).then(() => false),
    new Promise((resolve) => { timer = setTimeout(() => resolve(true), timeoutMs); })
  ]);
  clearTimeout(timer);
  if (timedOut) { killPidTree(child.pid); await exited(child); }
  return timedOut;
}

async function waitHealthy(port, timeoutMs = STARTUP_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) return true;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

test.after(async () => {
  for (const m of managers) { try { await m.stop(); } catch { /* best effort */ } }
  for (const c of children) {
    if (c.exitCode === null && c.signalCode === null && c.pid) {
      try { killPidTree(c.pid); } catch { /* gone */ }
      await exited(c);
    }
  }
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('IT-105-01: occupied port -- the real Bridge exits 1 with EADDRINUSE (probe C regression)', async () => {
  const port = await freePort();
  const blocker = net.createServer();
  await new Promise((resolve, reject) => { blocker.once('error', reject); blocker.listen(port, '127.0.0.1', resolve); });
  try {
    const b = spawnBridge({ port, dataDir: path.join(dir, 'port') });
    const timedOut = await waitExit(b.child, STARTUP_TIMEOUT_MS);
    assert.equal(timedOut, false, 'the Bridge must refuse the occupied port, not hang');
    assert.equal(b.child.exitCode, 1);
    assert.match(b.out.stderr, /EADDRINUSE/);
  } finally { await new Promise((r) => blocker.close(r)); }
});

test('IT-105-02: the wrapper turns the same conflict into a structured port-conflict diagnosis', async () => {
  const port = await freePort();
  const blocker = net.createServer();
  await new Promise((resolve, reject) => { blocker.once('error', reject); blocker.listen(port, '127.0.0.1', resolve); });
  const server = net.createServer();
  try {
    await assert.rejects(listenWithDiagnostics(server, { port }), (err) => {
      assert.equal(err.diagnostic.kind, 'port-conflict');
      assert.equal(err.diagnostic.code, 'PORT_IN_USE');
      assert.ok(err.diagnostic.recovery.length >= 2);
      return true;
    });
  } finally { await new Promise((r) => blocker.close(r)); }
});

test('IT-105-03: duplicate start -- second Bridge is refused with BRIDGE_ALREADY_RUNNING (probe D regression)', async () => {
  const dataDir = path.join(dir, 'dup');
  const p1 = await freePort();
  const p2 = await freePort();
  const b1 = spawnBridge({ port: p1, dataDir });
  assert.equal(await waitHealthy(p1), true, 'bridge#1 must boot');
  const b2 = spawnBridge({ port: p2, dataDir });
  const timedOut = await waitExit(b2.child, STARTUP_TIMEOUT_MS);
  assert.equal(timedOut, false);
  assert.equal(b2.child.exitCode, 1);
  assert.match(b2.out.stderr, /BRIDGE_ALREADY_RUNNING/);
  assert.match(b2.out.stderr, new RegExp(String(b1.child.pid)), 'the holder pid must be named');
  killPidTree(b1.child.pid);
  await exited(b1.child);
});

test('IT-105-04: stale-lock takeover after a force-kill (probe D+ regression)', async () => {
  const dataDir = path.join(dir, 'stale');
  const p1 = await freePort();
  const b1 = spawnBridge({ port: p1, dataDir });
  assert.equal(await waitHealthy(p1), true);
  killPidTree(b1.child.pid);           // /F: no exit hooks, the lock file stays
  await exited(b1.child);
  assert.equal(fs.existsSync(path.join(dataDir, 'bridge.lock')), true, 'force-kill leaves the lock behind');
  const p2 = await freePort();
  const b2 = spawnBridge({ port: p2, dataDir });
  assert.equal(await waitHealthy(p2), true, 'a new Bridge must take over the stale lock');
  killPidTree(b2.child.pid);
  await exited(b2.child);
});

test('IT-105-05: SidecarManager runs the real Bridge: health, log file, tree-reaping stop()', async () => {
  const port = await freePort();
  const dataDir = path.join(dir, 'managed');
  const logFile = path.join(dir, 'managed-sidecar.log');
  const m = new SidecarManager({
    args: ['server/index.mjs'],
    cwd: root,
    env: { ATS_PORT: String(port), ATS_DATA_DIR: dataDir },
    logFile,
    name: 'bridge'
  });
  managers.push(m);
  m.start();
  assert.equal(await waitHealthy(port), true, 'the managed Bridge must answer /api/health');
  assert.match(fs.readFileSync(logFile, 'utf8'), /bridge: http/, 'the startup banner must be in the log, not swallowed');
  const pid = m.child.pid;
  await m.stop();
  const exit = await m.waitExit();
  assert.ok(exit.code !== 0 || exit.signal, 'stop() ends the Bridge');
  // The port is free again: the listener is really gone.
  const probe = net.createServer();
  await new Promise((resolve, reject) => { probe.once('error', reject); probe.listen(port, '127.0.0.1', resolve); });
  await new Promise((r) => probe.close(r));
  assert.ok(pid > 0);
});

test('IT-105-06: force-killing the managed Bridge produces an abnormal-exit diagnosis', async () => {
  const port = await freePort();
  const dataDir = path.join(dir, 'killed');
  const logFile = path.join(dir, 'killed-sidecar.log');
  const m = new SidecarManager({
    args: ['server/index.mjs'],
    cwd: root,
    env: { ATS_PORT: String(port), ATS_DATA_DIR: dataDir },
    logFile,
    name: 'bridge-killed'
  });
  managers.push(m);
  const got = new Promise((resolve) => m.on('diagnostic', resolve));
  m.start();
  assert.equal(await waitHealthy(port), true);
  killPidTree(m.child.pid);
  const d = await Promise.race([got, new Promise((_, rej) => setTimeout(() => rej(new Error('no diagnosis')), 15_000))]);
  assert.equal(d.kind, 'abnormal-exit');
  assert.equal(d.name, 'bridge-killed');
  assert.match(fs.readFileSync(logFile, 'utf8'), /abnormal-exit/, 'the diagnosis is also a JSON line in the log');
});