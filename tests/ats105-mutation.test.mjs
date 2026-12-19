/**
 * ATS-105 -- mutation negative controls.
 *
 * A test that passes proves nothing unless it can fail. Two mutations, each
 * on a COPY of the server tree (the repository source is never modified):
 *
 *   M1: remove the explicit ENOENT/'error' handling from SidecarManager
 *       -> the missing-binary driver must NO LONGER produce a structured
 *          spawn-failure diagnosis (it crashes with an unhandled 'error').
 *   M2: remove the parent-death watchdog (installParentDeathWatch no-op)
 *       -> the force-kill harness must detect ORPHANED child+grandchild.
 *
 * Both mutants must go red AND the unmutated controls must stay green in
 * the same run; the summary line "mutants red: 2 / 2" is what the WBS
 * updater reads from the committed log.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const probes = path.join(root, 'tools', 'ats105-probes');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats105-mut-'));

const M1_ANCHOR = `    child.on('error', (err) => {
      this._record(diagnoseSpawnError(err, this.command));
      // A spawn that never got a pid (ENOENT) emits NO 'exit' event; the
      // exit promise must still settle or stop() would wait forever.
      if (child.pid === undefined) this._resolveExit({ code: null, signal: null });
    });`;
const M2_ANCHOR = '  const fd = options.fd ?? 3;';

const results = { M1: false, M2: false };

/** Copy the server tree and mutate sidecar.mjs with a strict anchor. */
function mutatedCopy(tag, anchor, replacement) {
  const serverDir = path.join(dir, tag, 'server');
  fs.cpSync(path.join(root, 'server'), serverDir, { recursive: true });
  const file = path.join(serverDir, 'sidecar.mjs');
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'); // CRLF checkout vs LF blob
  assert.ok(text.includes(anchor), `the mutation anchor must exist (${tag})`);
  fs.writeFileSync(file, text.replace(anchor, replacement), 'utf8');
  return pathToFileURL(file).href;
}

function runDriver(sidecarUrl, logFile) {
  const r = spawnSync(process.execPath, [path.join(probes, 'enoent-driver.mjs'), logFile], {
    encoding: 'utf8',
    env: { ...process.env, ATS105_SIDECAR_URL: sidecarUrl },
    timeout: 30_000,
    windowsHide: true
  });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

const alive = (pid) => {
  try { process.kill(pid, 0); return true; }
  catch (e) { return e.code === 'EPERM'; }
};

/** Force-kill scenario against a given sidecar module; returns orphan pids. */
async function forceKillOrphans(sidecarUrl, tag) {
  const readyFile = path.join(dir, `${tag}.ready.json`);
  const logFile = path.join(dir, `${tag}.log`);
  const parent = spawn(process.execPath, [
    path.join(probes, 'reap-parent.mjs'),
    'hang', readyFile, path.join(probes, 'reap-child.mjs'), logFile
  ], {
    cwd: root,
    env: { ...process.env, ATS105_SIDECAR_URL: sidecarUrl },
    stdio: 'ignore', windowsHide: true
  });
  const deadline = Date.now() + 30_000;
  while (!fs.existsSync(readyFile) && alive(parent.pid)) {
    if (Date.now() > deadline) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.ok(fs.existsSync(readyFile), `${tag}: child never became ready`);
  const { childPid, grandchildPid } = JSON.parse(fs.readFileSync(readyFile, 'utf8'));
  const kill = spawnSync('taskkill', ['/PID', String(parent.pid), '/F'], { windowsHide: true });
  if (kill.error) throw kill.error;
  await new Promise((resolve) => parent.once('exit', resolve));
  // Give any (mutated-away) reaping mechanism a fair window.
  await new Promise((r) => setTimeout(r, 5000));
  const orphans = [childPid, grandchildPid].filter(alive);
  // The mutation test must leave no orphans behind, red or green.
  if (alive(childPid)) {
    const cleanup = spawnSync('taskkill', ['/PID', String(childPid), '/T', '/F'], { windowsHide: true });
    if (cleanup.error) throw cleanup.error;
  }
  const cleanupDeadline = Date.now() + 10_000;
  while ([childPid, grandchildPid].some(alive) && Date.now() < cleanupDeadline) {
    await new Promise((r) => setTimeout(r, 100));
  }
  return orphans;
}

test.after(() => {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('M1 control: the unmutated manager diagnoses the missing binary', () => {
  const r = runDriver(pathToFileURL(path.join(root, 'server', 'sidecar.mjs')).href,
    path.join(dir, 'm1-control.log'));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /DIAGNOSTICS:/);
  const seen = JSON.parse(r.stdout.split('DIAGNOSTICS:')[1]);
  assert.ok(seen.some((d) => d.kind === 'spawn-failure' && d.errno === 'ENOENT'));
});

test('M1 mutant: without the explicit error handling the diagnosis disappears (RED)', () => {
  const url = mutatedCopy('m1', M1_ANCHOR, '    // MUTATION: explicit ENOENT handling removed');
  const r = runDriver(url, path.join(dir, 'm1-mutant.log'));
  const diagnosed = /DIAGNOSTICS:/.test(r.stdout)
    && /"kind":"spawn-failure"/.test(r.stdout);
  assert.equal(diagnosed, false,
    'removing the explicit ENOENT handling must remove the structured diagnosis');
  assert.ok(r.status !== 0 || !diagnosed, 'the mutant must crash or stay silent');
  results.M1 = true;
});

test('M2 control: the unmutated watchdog reaps the tree after a force-kill', async () => {
  const orphans = await forceKillOrphans(
    pathToFileURL(path.join(root, 'server', 'sidecar.mjs')).href, 'm2-control');
  assert.deepEqual(orphans, [], 'the real watchdog must leave no orphans');
});

test('M2 mutant: without the watchdog the harness detects orphans (RED)', async () => {
  const url = mutatedCopy('m2', M2_ANCHOR, '  return false; // MUTATION: parent-death watchdog removed');
  const orphans = await forceKillOrphans(url, 'm2-mutant');
  assert.ok(orphans.length >= 1,
    'removing the watchdog must leave the child tree orphaned after a force-kill');
  results.M2 = true;
});

test('summary: both mutants went red with green controls', () => {
  assert.equal(results.M1, true);
  assert.equal(results.M2, true);
  console.log('mutants red: 2 / 2');
});