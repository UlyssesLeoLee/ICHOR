/**
 * ATS-108 -- shared harness for the execution-gate probes.
 *
 * The fixture is the ATS-209/ATS-218 CLI-double pattern: a real project
 * folder with a `node_modules/@playwright/test/cli.js` double. The double
 * answers `test --help` with the option set the Bridge probes, and in HOLD
 * mode it stays alive and spawns a CHILD which spawns a GRANDCHILD -- a
 * real three-level node process tree, so "no orphan after stop" is measured
 * against processes that really exist.
 *
 * Every pid of the tree appends itself to the fixture's pids.jsonl (one
 * JSON line per process), so the probe can check liveness with
 * process.kill(pid, 0) afterwards. The hold flag and the pids path are
 * baked into the generated fixture source: the runner environment is
 * sealed (ATS-212) and carries no custom variables.
 *
 * Nothing here is a browser: the real-browser orphan item is recorded as
 * environment-blocked when the Playwright CLI/browsers are absent
 * (docs/evidence/ATS-107/ is the background, not this measurement).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { freePort } from '../../tests/helpers/free-port.mjs';

export const ROOT = path.resolve(import.meta.dirname, '..', '..');

/**
 * The CLI double source. The runner environment is SEALED (ATS-212): custom
 * variables do not reach the child, so the hold flag and the pids-file path
 * are baked into the generated source as literals, not passed via env.
 */
function cliDoubleSource({ hold, pidsFile }) {
  return `
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const argv = process.argv.slice(2);
if (argv.includes('--version')) { console.log('1.65.0'); process.exit(0); }
if (argv.includes('--help')) {
  console.log('Usage: npx playwright test [options] [test-filter]');
  console.log('  --reporter <reporter>');
  console.log('  --output <dir>');
  console.log('  --trace <mode>');
  console.log('  --workers <workers>');
  process.exit(0);
}
const pidsFile = ${JSON.stringify(pidsFile)};
const HOLD = ${hold ? 'true' : 'false'};
const note = (pid, role) => {
  if (pidsFile) fs.appendFileSync(pidsFile, JSON.stringify({ pid, role }) + String.fromCharCode(10));
};
if (HOLD && argv.includes('test')) {
  note(process.pid, 'engine');
  // The CHILD (a real file of the fixture) spawns the GRANDCHILD and stays
  // alive; both note their pids, so the probe measures a real 3-level tree.
  // DETACHED on purpose: in this sandbox a non-detached child dies with its
  // parent, which would MASK orphans; detached processes survive their
  // parent, so "no orphan after stop" is a real measurement here.
  const child = spawn(process.execPath, [path.join(__dirname, '..', '..', '..', 'ats108-child.cjs')], { stdio: 'ignore', env: process.env, detached: true });
  child.unref();
  setInterval(() => {}, 1000);
} else {
  const out = process.env.PLAYWRIGHT_JSON_OUTPUT_FILE;
  if (!out) { console.log('test-double: no output file'); process.exit(0); }
  const folder = path.dirname(out);
  const oi = process.argv.indexOf('--output');
  const output = oi >= 0 ? process.argv[oi + 1] : path.join(folder, 'results');
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(out, JSON.stringify({
    config: { rootDir: process.cwd().split(path.sep).join('/') },
    suites: [{ file: 'tests/pass.spec.ts', specs: [{ title: 'simulated success', file: 'tests/pass.spec.ts', line: 1, tests: [{ status: 'expected', results: [{ duration: 12 }] }] }] }],
  }));
  fs.mkdirSync(path.join(folder, 'html'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'html', 'index.html'), '<h1>fixture report</h1>');
  fs.writeFileSync(path.join(output, 'fixture-trace.zip'), 'not a real trace');
  console.log('test-double: one passing case');
}
`;
}

/** Create the fixture project + isolated data dir under a fresh temp dir. */
export function makeFixture(prefix = 'ats108-probe-', { hold = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const project = path.join(dir, 'fake-pw');
  const data = path.join(dir, 'data');
  const pidsFile = path.join(dir, 'pids.jsonl');
  fs.mkdirSync(path.join(project, 'node_modules', '@playwright', 'test'), { recursive: true });
  fs.mkdirSync(path.join(project, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(project, 'package.json'), '{}');
  fs.writeFileSync(path.join(project, 'playwright.config.ts'), 'export default {}');
  fs.writeFileSync(path.join(project, 'tests', 'pass.spec.ts'), "test('simulated success', ()=>{});\n");
  fs.writeFileSync(path.join(project, 'node_modules', '@playwright', 'test', 'cli.js'), cliDoubleSource({ hold, pidsFile }));
  // The CHILD process of the hold-mode tree (spawns the GRANDCHILD). The
  // pids path is a literal here too -- the sealed env carries no custom keys.
  const grandchildScript = `require('fs').appendFileSync(${JSON.stringify(pidsFile)},JSON.stringify({pid:process.pid,role:'grandchild'})+String.fromCharCode(10));setInterval(()=>{},1000)`;
  fs.writeFileSync(path.join(project, 'ats108-child.cjs'), [
    "const fs=require('fs');const {spawn}=require('child_process');",
    `fs.appendFileSync(${JSON.stringify(pidsFile)},JSON.stringify({pid:process.pid,role:'child'})+String.fromCharCode(10));`,
    `const g=spawn(process.execPath,['-e',${JSON.stringify(grandchildScript)}],{stdio:'ignore',env:process.env,detached:true});`,
    'g.unref();setInterval(()=>{},1000);',
  ].join('\n'));
  return { dir, project, data, pidsFile };
}

/**
 * Start the real Bridge. `serverEntry` may point at a COPY of index.mjs
 * (the mutation/wiring verification runs against a copy, never the tree).
 * `env` overrides are merged over the sealed test environment.
 */
export function startBridge({ port, dataDir, serverEntry = path.join(ROOT, 'server', 'index.mjs'), env = {}, hold = false, pidsFile = null, stderrFile = null }) {
  const merged = {
    ...process.env,
    ATS_PORT: String(port),
    ATS_DATA_DIR: dataDir,
    // Environment accommodation (recorded in the evidence): on the delivery
    // machine PowerShell startup degraded to a 10s timeout, and the Bridge's
    // lock-verify interval (default 5s) reads the holder's start time via
    // PowerShell SYNCHRONOUSLY -- the event loop would be blocked almost
    // permanently and every API request would time out. The interval is
    // stretched for the test run; the behaviour under test (cancel /
    // recovery / idempotence) does not involve the lock-verify tick.
    ATS_LOCK_VERIFY_MS: '3600000',
    ...(hold ? { ATS108_HOLD: '1' } : {}),
    ...(pidsFile ? { ATS108_PIDS_FILE: pidsFile } : {}),
    ...env,
  };
  const cp = spawn(process.execPath, [serverEntry], {
    cwd: ROOT,
    env: merged,
    stdio: ['ignore', 'ignore', stderrFile ? fs.openSync(stderrFile, 'a') : 'ignore'],
  });
  return cp;
}

export async function ready(port, tries = 400) {
  for (let i = 0; i < tries; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(5000) })).ok) return true;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}

export async function api(port, token, endpoint, method = 'GET', payload) {
  const r = await fetch(`http://127.0.0.1:${port}${endpoint}`, {
    method,
    headers: { ...(token ? { 'X-ATS-Token': token } : {}), ...(payload ? { 'Content-Type': 'application/json' } : {}) },
    body: payload ? JSON.stringify(payload) : undefined,
    // 30s: under the delivery sandbox a git spawnSync inside the Bridge
    // can take seconds per call; a 5s window false-failed the copy runs.
    signal: AbortSignal.timeout(30000),
  });
  return [r.status, await r.json().catch(() => null)];
}

export async function session(port) {
  const [, body] = await api(port, null, '/api/session');
  return body.token;
}

/** Wait until the run reaches one of `statuses`; returns the run record. */
export async function waitRun(port, token, id, statuses, tries = 200) {
  for (let i = 0; i < tries; i++) {
    const [, body] = await api(port, token, `/api/runs/${id}`);
    const run = body?.run;
    if (run && statuses.includes(run.status)) return run;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`run ${id} did not reach ${statuses.join('|')}`);
}

/** True when the pid is alive (signal 0 probes existence on both platforms). */
export function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

export function readPids(pidsFile) {
  if (!fs.existsSync(pidsFile)) return [];
  return fs.readFileSync(pidsFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

/** Kill a whole tree by pid (the probe's OWN path still has taskkill). */
export function killTreeHard(pid) {
  if (!pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 10000 });
  } else {
    try { process.kill(-pid, 'SIGKILL'); } catch { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
  }
}

export async function stopBridge(cp) {
  if (!cp || cp.exitCode !== null) return;
  killTreeHard(cp.pid);
  await new Promise((r) => { cp.once('close', r); setTimeout(r, 5000); });
}

/** A PATH without the Windows system directories: taskkill becomes ENOENT. */
export function pathWithoutSystemDirs() {
  const sep = path.delimiter;
  return String(process.env.PATH || '').split(sep)
    .filter((p) => !/system32|syswow64/i.test(p))
    .join(sep);
}

export { freePort };