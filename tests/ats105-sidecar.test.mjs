/**
 * ATS-105 -- unit tests of the Node-side Sidecar manager (server/sidecar.mjs).
 *
 * Zero dependencies, no hardcoded ports: every port comes from freePort().
 * The lock diagnostics are tested against the REAL core.mjs lock (the
 * semantics are core's; sidecar.mjs only attaches the diagnosis).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { freePort } from './helpers/free-port.mjs';
import {
  diagnoseSpawnError, listenWithDiagnostics, acquireLockWithDiagnostics,
  SidecarManager, installParentDeathWatch
} from '../server/sidecar.mjs';
import { releaseBridgeLock } from '../server/core.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats105-ut-'));

test.after(() => {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('UT-105-01: ENOENT on node is diagnosed as NODE_MISSING with recovery steps', () => {
  const err = Object.assign(new Error('spawn node ENOENT'), { code: 'ENOENT', syscall: 'spawn node' });
  const d = diagnoseSpawnError(err, 'node');
  assert.equal(d.kind, 'spawn-failure');
  assert.equal(d.code, 'NODE_MISSING');
  assert.match(d.message, /ENOENT/);
  assert.ok(Array.isArray(d.recovery) && d.recovery.length >= 1);
  assert.match(d.recovery.join('\n'), /Node\.js/);
});

test('UT-105-02: a missing sidecar binary produces a structured diagnostic, not silence', async () => {
  const logFile = path.join(dir, 'missing.log');
  const m = new SidecarManager({ command: `node-missing-ats105-${process.pid}`, logFile, name: 'missing' });
  const got = new Promise((resolve) => m.on('diagnostic', resolve));
  m.start();
  const d = await Promise.race([got, new Promise((_, rej) => setTimeout(() => rej(new Error('no diagnostic')), 10_000))]);
  assert.equal(d.kind, 'spawn-failure');
  assert.equal(d.code, 'COMMAND_NOT_FOUND');
  assert.equal(d.errno, 'ENOENT');
  // The diagnosis is also on disk, not only in the event.
  const logged = fs.readFileSync(logFile, 'utf8');
  assert.match(logged, /spawn-failure/);
  await m.stop();
});

test('UT-105-03: listenWithDiagnostics resolves the actual address on a free port', async () => {
  const port = await freePort();
  const server = net.createServer();
  try {
    const addr = await listenWithDiagnostics(server, { port });
    assert.equal(addr.port, port);
    assert.equal(addr.host, '127.0.0.1');
  } finally { await new Promise((r) => server.close(r)); }
});

test('UT-105-04: an occupied port rejects with a structured port-conflict diagnostic', async () => {
  const port = await freePort();
  const blocker = net.createServer();
  await new Promise((resolve, reject) => { blocker.once('error', reject); blocker.listen(port, '127.0.0.1', resolve); });
  const server = net.createServer();
  try {
    await assert.rejects(
      listenWithDiagnostics(server, { port }),
      (err) => {
        assert.equal(err.code, 'EADDRINUSE');
        assert.equal(err.diagnostic.kind, 'port-conflict');
        assert.equal(err.diagnostic.code, 'PORT_IN_USE');
        assert.equal(err.diagnostic.port, port);
        assert.ok(err.diagnostic.recovery.length >= 2);
        assert.match(err.diagnostic.recovery.join('\n'), /ATS_PORT/);
        return true;
      }
    );
  } finally { await new Promise((r) => blocker.close(r)); }
});

test('UT-105-05: duplicate start on the real lock carries a duplicate-start diagnostic', () => {
  const lock = path.join(dir, 'lockdata', 'bridge.lock');
  acquireLockWithDiagnostics(lock);
  try {
    assert.throws(
      () => acquireLockWithDiagnostics(lock),
      (e) => {
        assert.equal(e.code, 'BRIDGE_ALREADY_RUNNING');
        assert.equal(e.diagnostic.kind, 'duplicate-start');
        assert.equal(e.diagnostic.holder.pid, process.pid);
        assert.match(e.diagnostic.recovery.join('\n'), /tasklist/);
        return true;
      }
    );
  } finally { releaseBridgeLock(lock); }
});

test('UT-105-06: an abnormal exit is diagnosed with the log tail and exit code', async () => {
  const logFile = path.join(dir, 'abnormal.log');
  const m = new SidecarManager({
    args: ['-e', "console.error('boom-ats105');process.exit(7)"],
    logFile, name: 'crasher'
  });
  const got = new Promise((resolve) => m.on('diagnostic', resolve));
  m.start();
  const exit = await m.waitExit();
  assert.equal(exit.code, 7);
  const d = await got;
  assert.equal(d.kind, 'abnormal-exit');
  assert.equal(d.exitCode, 7);
  assert.match(d.logTail, /boom-ats105/);
  const logged = fs.readFileSync(logFile, 'utf8');
  assert.match(logged, /boom-ats105/);          // stderr went to the log, not to null
  assert.match(logged, /abnormal-exit/);        // the diagnosis is a JSON line in the log
});

test('UT-105-07: abnormal exit caused by EADDRINUSE is classified as port-conflict', async () => {
  const logFile = path.join(dir, 'portconf.log');
  const m = new SidecarManager({
    args: ['-e', "console.error('Error: listen EADDRINUSE: address already in use');process.exit(1)"],
    logFile, name: 'port-crasher'
  });
  const got = new Promise((resolve) => m.on('diagnostic', resolve));
  m.start();
  const d = await got;
  assert.equal(d.kind, 'abnormal-exit');
  assert.equal(d.cause, 'port-conflict');
  assert.match(d.recovery.join('\n'), /ATS_PORT/);
});

test('UT-105-08: stdout/stderr of a healthy child land in the log file; stop() is idempotent', async () => {
  const logFile = path.join(dir, 'healthy.log');
  const m = new SidecarManager({
    args: ['-e', "console.log('hello-ats105');console.error('warn-ats105');setInterval(()=>{},1000)"],
    logFile, name: 'sleeper'
  });
  m.start();
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const t = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '';
    if (t.includes('hello-ats105') && t.includes('warn-ats105')) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  const logged = fs.readFileSync(logFile, 'utf8');
  assert.match(logged, /hello-ats105/);
  assert.match(logged, /warn-ats105/);
  await m.stop();
  await m.stop();   // second stop must be a no-op, not a throw
  const exit = await m.waitExit();
  assert.ok(exit.code !== 0 || exit.signal, 'a killed child did not exit cleanly');
  assert.equal(m.diagnostics.filter((d) => d.kind === 'abnormal-exit').length, 0,
    'a deliberate stop() must NOT be reported as an abnormal exit');
});

test('UT-105-09: the watchdog installs nothing when the pipe fd does not exist', () => {
  // Use a fd number that is definitely closed: open then close a file.
  const fd = fs.openSync(path.join(dir, 'fd-probe'), 'w');
  fs.closeSync(fd);
  assert.equal(installParentDeathWatch({ fd }), false,
    'a standalone run (no parent pipe) must not arm a self-kill');
});

test('UT-105-10: start() twice is refused with SIDECAR_ALREADY_STARTED', async () => {
  const m = new SidecarManager({ args: ['-e', 'setInterval(()=>{},1000)'], name: 'double' });
  m.start();
  try {
    assert.throws(() => m.start(), /SIDECAR_ALREADY_STARTED/);
  } finally { await m.stop(); }
});
test('UT-105-11: a non-FIFO POSIX fd 3 (CI runner/socket) does not arm the watchdog', () => {
  // On Linux/macOS CI, fd 3 can be an open socket/eventfd/regular file rather
  // than the parent-death pipe. Watching it via fs.createReadStream makes
  // libuv's epoll/kqueue poller abort the process (SIGABRT, kqueue.c:294).
  if (process.platform === 'win32') return;
  const fd = fs.openSync(path.join(dir, 'non-fifo-fd3'), 'w');
  try {
    assert.equal(installParentDeathWatch({ fd }), false,
      'a non-FIFO fd must be ignored instead of watched');
  } finally {
    fs.closeSync(fd);
  }
});

test('UT-105-12: POSIX never arms the implicit fd 3 watchdog inherited from a runner', () => {
  if (process.platform === 'win32') return;
  assert.equal(installParentDeathWatch(), false,
    'an inherited fd 3 on macOS/Linux must not be watched as a parent-death pipe');
});
