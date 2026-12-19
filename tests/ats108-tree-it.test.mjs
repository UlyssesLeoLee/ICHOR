/**
 * ATS-108 IT -- the tree kill against REAL processes (no Bridge).
 *
 * A real three-level node tree (parent -> child -> grandchild). The lower
 * two are DETACHED: in this sandbox a non-detached child dies with its
 * parent, which would MASK orphans (docs/55 §1.4); detached processes
 * survive their parent, so "the whole tree is gone" is a real measurement.
 *
 * Windows-only (the taskkill path); the POSIX logic is covered by the
 * injectable UTs. Skips are reported, never counted as passes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createTreeKiller, KILL_STRATEGY } from '../server/execution/cancel.mjs';

const WIN = process.platform === 'win32';

function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
function killHard(pid) {
  if (WIN) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 10000 });
  else { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
}

/** Build the three fixture scripts and start the tree; returns the pids. */
async function startTree(dir) {
  const pidsFile = path.join(dir, 'pids.jsonl');
  const note = (role) => `require('fs').appendFileSync(${JSON.stringify(pidsFile)},JSON.stringify({pid:process.pid,role:${JSON.stringify(role)}})+String.fromCharCode(10));`;
  fs.writeFileSync(path.join(dir, 'grandchild.cjs'), `${note('grandchild')}setInterval(()=>{},1000);`);
  fs.writeFileSync(path.join(dir, 'child.cjs'), [
    "const {spawn}=require('child_process');",
    note('child'),
    `const g=spawn(process.execPath,[${JSON.stringify(path.join(dir, 'grandchild.cjs'))}],{stdio:'ignore',detached:true});`,
    'g.unref();setInterval(()=>{},1000);',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'parent.cjs'), [
    "const {spawn}=require('child_process');",
    note('parent'),
    `const c=spawn(process.execPath,[${JSON.stringify(path.join(dir, 'child.cjs'))}],{stdio:'ignore',detached:true});`,
    'c.unref();setInterval(()=>{},1000);',
  ].join('\n'));
  const parent = spawn(process.execPath, [path.join(dir, 'parent.cjs')], { stdio: 'ignore', detached: true });
  parent.unref();
  const pids = [];
  for (let i = 0; i < 200; i++) {
    pids.length = 0;
    if (fs.existsSync(pidsFile)) {
      for (const line of fs.readFileSync(pidsFile, 'utf8').split('\n').filter(Boolean)) pids.push(JSON.parse(line));
    }
    if (pids.length >= 3) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  return { parent, pids, pidsFile };
}

async function waitAllDead(pids, ms = 8000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (pids.every((p) => !pidAlive(p.pid))) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return pids.every((p) => !pidAlive(p.pid));
}

test('IT-108-T01: killTree removes the WHOLE real tree (parent+child+grandchild)', { skip: !WIN && 'taskkill path is Windows-only' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats108-tree-'));
  const { pids } = await startTree(dir);
  try {
    assert.equal(pids.length, 3, 'the tree must form');
    assert.ok(pids.every((p) => pidAlive(p.pid)));
    const parentPid = pids.find((p) => p.role === 'parent').pid;
    const killTree = createTreeKiller({ timeoutMs: 8000 });
    const result = await killTree({ pid: parentPid, kill: () => killHard(parentPid) });
    assert.equal(result.ok, true);
    assert.equal(result.strategy, KILL_STRATEGY.TASKKILL);
    assert.equal(result.degraded, false);
    assert.ok(await waitAllDead(pids), `no orphan may survive: ${JSON.stringify(pids.filter((p) => pidAlive(p.pid)))}`);
  } finally {
    for (const p of pids) killHard(p.pid);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('IT-108-T02: a REAL ENOENT spawn does not crash -- degraded fallback is reported', { skip: !WIN && 'taskkill path is Windows-only' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats108-enoent-'));
  const { pids } = await startTree(dir);
  try {
    assert.equal(pids.length, 3);
    const parentPid = pids.find((p) => p.role === 'parent').pid;
    // A spawn of a binary that really does not exist: the 'error' event
    // is a REAL ENOENT, exactly the B-01 fact. The process must survive.
    const killTree = createTreeKiller({
      spawnFn: (cmd, args, opts) => spawn('ats108-no-such-binary-anywhere', args, opts),
      timeoutMs: 8000,
    });
    // The fallback is a DIRECT kill (TerminateProcess), not a tree kill.
    const result = await killTree({ pid: parentPid, kill: () => process.kill(parentPid, 'SIGKILL') });
    assert.equal(result.degraded, true);
    assert.match(result.reason, /taskkill-unavailable:ENOENT/);
    assert.ok(!pidAlive(parentPid), 'the fallback kills the direct child');
    // The detached descendants survive a direct-only kill: that is the
    // documented degradation boundary, and the reason /T matters.
  } finally {
    for (const p of pids) killHard(p.pid);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('IT-108-T03: negative control -- killing ONLY the direct child leaves orphans (the harness discriminates)', { skip: !WIN && 'taskkill path is Windows-only' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats108-orphan-'));
  const { pids } = await startTree(dir);
  try {
    assert.equal(pids.length, 3);
    const parentPid = pids.find((p) => p.role === 'parent').pid;
    // DIRECT kill only (TerminateProcess, no /T): the product defect shape.
    process.kill(parentPid, 'SIGKILL');
    await new Promise((r) => setTimeout(r, 500));
    const orphans = pids.filter((p) => p.role !== 'parent' && pidAlive(p.pid));
    assert.ok(orphans.length >= 1, 'a direct-only kill MUST leave the detached descendants alive, or the T01 assertion proves nothing');
  } finally {
    for (const p of pids) killHard(p.pid);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});