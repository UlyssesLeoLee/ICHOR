/**
 * ATS-108 UT -- the safe tree kill and the stop decision (cancel.mjs).
 *
 * The B-01 regression anchor: a taskkill spawn whose 'error' event fires
 * (ENOENT) must NOT crash the process -- the killer listens, falls back to
 * the direct child, and REPORTS the degradation. The fakes drive ENOENT /
 * non-zero exit / timeout deterministically; the real-process measurement
 * lives in tests/ats108-tree-it.test.mjs.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createTreeKiller, planStop, KILL_STRATEGY } from '../server/execution/cancel.mjs';
import { RUN_STATUS, TERMINAL_RUN_STATUS } from '../server/execution/model.mjs';

function fakeChild(pid = 4242) {
  const child = new EventEmitter();
  child.pid = pid;
  child.kills = [];
  child.kill = (sig) => { child.kills.push(sig ?? 'SIGTERM'); };
  return child;
}
function fakeTaskkill() {
  const tk = new EventEmitter();
  tk.killed = false;
  tk.kill = () => { tk.killed = true; };
  return tk;
}

test('UT-108-C01: taskkill ENOENT is LISTENED FOR -- fallback, no crash (B-01)', async () => {
  const child = fakeChild();
  const tk = fakeTaskkill();
  const logs = [];
  const killTree = createTreeKiller({
    platform: 'win32',
    spawnFn: () => { queueMicrotask(() => tk.emit('error', Object.assign(new Error('spawn taskkill ENOENT'), { code: 'ENOENT' }))); return tk; },
    log: (m) => logs.push(m),
    timeoutMs: 500,
  });
  const result = await killTree(child);
  assert.equal(result.ok, true);
  assert.equal(result.degraded, true);
  assert.equal(result.strategy, KILL_STRATEGY.DIRECT);
  assert.match(result.reason, /taskkill-unavailable:ENOENT/);
  assert.deepEqual(child.kills, ['SIGTERM'], 'the fallback kills the direct child');
  assert.equal(logs.length, 1, 'the degradation is reported, not silent');
});

test('UT-108-C02: taskkill exit 0 -- the whole tree is killed, no fallback', async () => {
  const child = fakeChild();
  const tk = fakeTaskkill();
  const killTree = createTreeKiller({
    platform: 'win32',
    spawnFn: (cmd, args) => {
      assert.equal(cmd, 'taskkill');
      assert.deepEqual(args, ['/PID', '4242', '/T', '/F']);
      queueMicrotask(() => tk.emit('close', 0));
      return tk;
    },
    timeoutMs: 500,
  });
  const result = await killTree(child);
  assert.deepEqual(result, { ok: true, strategy: KILL_STRATEGY.TASKKILL, degraded: false, reason: '' });
  assert.deepEqual(child.kills, []);
});

test('UT-108-C03: taskkill non-zero exit -- fallback with the exit reason', async () => {
  const child = fakeChild();
  const tk = fakeTaskkill();
  const killTree = createTreeKiller({
    platform: 'win32',
    spawnFn: () => { queueMicrotask(() => tk.emit('close', 128)); return tk; },
    timeoutMs: 500,
  });
  const result = await killTree(child);
  assert.equal(result.degraded, true);
  assert.match(result.reason, /taskkill-exit-128/);
  assert.deepEqual(child.kills, ['SIGTERM']);
});

test('UT-108-C04: taskkill hangs -- timeout falls back and does not leave it unlistened', async () => {
  const child = fakeChild();
  const tk = fakeTaskkill();
  const killTree = createTreeKiller({
    platform: 'win32',
    spawnFn: () => tk, // never emits
    timeoutMs: 30,
  });
  const result = await killTree(child);
  assert.equal(result.degraded, true);
  assert.match(result.reason, /taskkill-timeout/);
  assert.equal(tk.killed, true, 'the hung taskkill is killed best-effort');
  assert.deepEqual(child.kills, ['SIGTERM']);
});

test('UT-108-C05: synchronous spawn failure is the same fact as an error event', async () => {
  const child = fakeChild();
  const killTree = createTreeKiller({
    platform: 'win32',
    spawnFn: () => { throw Object.assign(new Error('nope'), { code: 'ENOENT' }); },
    timeoutMs: 500,
  });
  const result = await killTree(child);
  assert.equal(result.degraded, true);
  assert.match(result.reason, /taskkill-unavailable:ENOENT/);
});

test('UT-108-C06: fallback on an already-dead child is ok (ESRCH), other failures are honest', async () => {
  const dead = fakeChild();
  dead.kill = () => { throw Object.assign(new Error('gone'), { code: 'ESRCH' }); };
  const killTree = createTreeKiller({
    platform: 'win32',
    spawnFn: () => { const tk = fakeTaskkill(); queueMicrotask(() => tk.emit('error', Object.assign(new Error('x'), { code: 'ENOENT' }))); return tk; },
    timeoutMs: 500,
  });
  const r1 = await killTree(dead);
  assert.equal(r1.ok, true);
  assert.equal(r1.strategy, KILL_STRATEGY.NONE);
  const refused = fakeChild();
  refused.kill = () => { throw Object.assign(new Error('nope'), { code: 'EPERM' }); };
  const r2 = await killTree(refused);
  assert.equal(r2.ok, false);
  assert.match(r2.reason, /direct kill failed: EPERM/);
});

test('UT-108-C07: no child / bad pid is refused without touching anything', async () => {
  const killTree = createTreeKiller({ platform: 'win32' });
  assert.equal((await killTree(null)).ok, false);
  assert.equal((await killTree({ pid: 0 })).reason, 'no-child');
});

test('UT-108-C08: POSIX -- the process group gets SIGTERM first', async () => {
  const child = fakeChild(777);
  const calls = [];
  const killTree = createTreeKiller({
    platform: 'linux',
    killFn: (pid, sig) => { calls.push([pid, sig]); if (sig === 'SIGTERM') queueMicrotask(() => child.emit('close', 0)); },
    timeoutMs: 200,
  });
  const result = await killTree(child);
  assert.equal(result.ok, true);
  assert.equal(result.strategy, KILL_STRATEGY.GROUP_SIGTERM);
  assert.deepEqual(calls[0], [-777, 'SIGTERM']);
});

test('UT-108-C09: POSIX -- no group falls back to the direct child; ESRCH means already gone', async () => {
  const child = fakeChild(778);
  child.kill = (sig) => { child.kills.push(sig); if (sig === 'SIGTERM') queueMicrotask(() => child.emit('close', 0)); };
  const killTree = createTreeKiller({
    platform: 'linux',
    killFn: (pid, sig) => {
      if (pid < 0) throw Object.assign(new Error('no group'), { code: 'EPERM' });
      if (sig === 'SIGTERM') queueMicrotask(() => child.emit('close', 0));
    },
    timeoutMs: 200,
  });
  const result = await killTree(child);
  assert.equal(result.strategy, KILL_STRATEGY.DIRECT);
  assert.deepEqual(child.kills, ['SIGTERM']);
  const gone = fakeChild(779);
  const killTree2 = createTreeKiller({
    platform: 'linux',
    killFn: () => { throw Object.assign(new Error('gone'), { code: 'ESRCH' }); },
    timeoutMs: 200,
  });
  const r2 = await killTree2(gone);
  assert.equal(r2.strategy, KILL_STRATEGY.NONE);
  assert.equal(r2.reason, 'already-exited');
});

test('UT-108-C10: POSIX -- SIGTERM timeout escalates to SIGKILL and says so', async () => {
  const child = fakeChild(780); // never closes
  let alive = true;
  const calls = [];
  const killTree = createTreeKiller({
    platform: 'linux',
    killFn: (pid, sig) => {
      calls.push([pid, sig]);
      if (sig === 'SIGKILL') alive = false;
      if (sig === 0 && !alive) throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    },
    timeoutMs: 20,
  });
  const result = await killTree(child);
  assert.equal(result.ok, true);
  assert.equal(result.degraded, true);
  assert.match(result.reason, /sigterm-timeout-sigkill-escalated/);
  assert.ok(calls.some(([pid, sig]) => pid === -780 && sig === 'SIGKILL'));
});

test('UT-108-C11: planStop -- every terminal status refuses with ZERO side effects', () => {
  for (const status of TERMINAL_RUN_STATUS) {
    for (const hasJob of [true, false]) {
      assert.deepEqual(planStop({ status }, { hasJob }), { action: 'refuse', code: 'RUN_NOT_ACTIVE' }, status);
    }
  }
});

test('UT-108-C12: planStop -- no job releases the in-flight statuses (incl. cancelling)', () => {
  for (const status of ['queued', 'running', 'cancelling']) {
    const plan = planStop({ status }, { hasJob: false });
    assert.equal(plan.action, 'release', status);
    assert.match(plan.reason, /without a live engine/);
  }
  assert.equal(planStop({ status: 'mystery' }, { hasJob: false }).action, 'noop');
});

test('UT-108-C13: planStop -- cancel vs reinforce (no second cancelling event)', () => {
  assert.equal(planStop({ status: RUN_STATUS.RUNNING }, { hasJob: true }).action, 'cancel');
  assert.equal(planStop({ status: RUN_STATUS.QUEUED }, { hasJob: true }).action, 'cancel');
  assert.equal(planStop({ status: RUN_STATUS.CANCELLING }, { hasJob: true }).action, 'reinforce');
  assert.equal(planStop({ status: 'mystery' }, { hasJob: true }).action, 'noop');
});