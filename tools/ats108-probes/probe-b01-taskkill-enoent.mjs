/**
 * ATS-108 probe B-01 -- the unlistened `spawn('taskkill')` error event.
 *
 * WBS risk column (ATS-108 row): cancelRun() kills the engine tree with
 * `spawn('taskkill', ...)` and NOBODY listens for the child's 'error'
 * event. When taskkill cannot be found (ENOENT), Node emits 'error' on the
 * ChildProcess; an EventEmitter 'error' with no listener THROWS -- the
 * whole Bridge dies.
 *
 * This probe reproduces it on the REAL Bridge: the Bridge is started with
 * a PATH that does not contain the Windows system directories, so
 * `taskkill` resolves to ENOENT exactly as on a machine where it is
 * unavailable. A hold-mode run (a real 3-level node tree) is started and
 * then stopped over HTTP.
 *
 * Modes:
 *   (default)          expect the DEFECT: the Bridge crashes on /stop.
 *   --expect-survive   expect the FIX: the Bridge survives, the run ends
 *                      cancelled, and no process of the tree is orphaned.
 *   --server PATH      run against a COPY of server/index.mjs (the wiring
 *                      verification copy; the real tree is never edited).
 *
 * Exit 0 when the expectation of the mode is met, 1 otherwise.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  ROOT, makeFixture, startBridge, ready, api, session, waitRun,
  pidAlive, readPids, killTreeHard, stopBridge, pathWithoutSystemDirs, freePort,
} from './lib-harness.mjs';

const argv = process.argv.slice(2);
const EXPECT_SURVIVE = argv.includes('--expect-survive');
const si = argv.indexOf('--server');
const serverEntry = si >= 0 ? path.resolve(argv[si + 1]) : path.join(ROOT, 'server', 'index.mjs');

console.log(`# probe B-01: taskkill ENOENT on /stop (${EXPECT_SURVIVE ? 'expect-survive' : 'expect-defect'})`);
console.log(`# server entry: ${serverEntry}`);
console.log(`# node ${process.version} platform ${process.platform}`);
if (process.platform !== 'win32') {
  console.log('SKIP: the taskkill path is Windows-only; on POSIX cancelRun uses cp.kill (no spawn).');
  process.exit(0);
}

const fx = makeFixture('ats108-b01-');
const port = await freePort();
const stderrFile = path.join(fx.dir, 'bridge-stderr.log');
let bridge = null;
let enginePids = [];
let verdict = 1;
try {
  bridge = startBridge({
    port, dataDir: fx.data, serverEntry, hold: true, pidsFile: fx.pidsFile, stderrFile,
    env: { PATH: pathWithoutSystemDirs() },
  });
  if (!(await ready(port))) throw new Error('the bridge did not boot');
  const token = await session(port);
  const [, proj] = await api(port, token, '/api/projects', 'POST', { path: fx.project });
  const [code, body] = await api(port, token, `/api/projects/${proj.project.id}/run`, 'POST', { file: 'tests/pass.spec.ts' });
  if (code !== 202) throw new Error(`run refused: ${code} ${JSON.stringify(body)}`);
  const runId = body.run.id;
  await waitRun(port, token, runId, ['running']);
  // Wait for the whole tree to exist.
  for (let i = 0; i < 100 && readPids(fx.pidsFile).length < 3; i++) await new Promise((r) => setTimeout(r, 50));
  enginePids = readPids(fx.pidsFile);
  console.log(`# tree pids: ${JSON.stringify(enginePids)}`);
  if (enginePids.length < 3) throw new Error('the hold-mode tree did not form');

  const crashed = new Promise((r) => bridge.once('exit', (c, s) => r({ code: c, signal: s })));
  let stopAnswer = null;
  try { stopAnswer = await api(port, token, `/api/runs/${runId}/stop`, 'POST'); } catch (e) { stopAnswer = ['fetch-failed', String(e)]; }
  console.log(`# /stop answer: ${JSON.stringify(stopAnswer)}`);
  const exit = await Promise.race([crashed, new Promise((r) => setTimeout(() => r(null), 5000))]);
  const alive = await ready(port, 10);
  const stderr = fs.existsSync(stderrFile) ? fs.readFileSync(stderrFile, 'utf8') : '';
  const orphans = enginePids.filter((p) => pidAlive(p.pid));
  console.log(`# bridge exit: ${JSON.stringify(exit)}; health after stop: ${alive ? 'alive' : 'dead'}`);
  console.log(`# orphans after stop: ${JSON.stringify(orphans)}`);
  if (stderr.trim()) console.log(`# bridge stderr (tail):\n${stderr.split('\n').slice(-25).join('\n')}`);

  if (!EXPECT_SURVIVE) {
    const enoent = /ENOENT/i.test(stderr) && /taskkill/i.test(stderr);
    const unhandled = /ERR_UNHANDLED_ERROR|Unhandled 'error' event/i.test(stderr);
    if (!alive && exit && enoent) {
      console.log(`RESULT: DEFECT REPRODUCED -- the Bridge crashed on /stop (taskkill ENOENT, unhandled 'error' event: ${unhandled}); orphans: ${orphans.length}`);
      verdict = 0;
    } else {
      console.log('RESULT: the defect did NOT reproduce (bridge alive or no ENOENT crash) -- see the facts above.');
      verdict = 1;
    }
  } else {
    let run = null;
    if (alive) {
      const t2 = await session(port);
      run = await waitRun(port, t2, runId, ['cancelled', 'interrupted', 'failed', 'error', 'passed']).catch(() => null);
    }
    const noOrphans = orphans.length === 0;
    // The documented degradation boundary (docs/55 §7): without taskkill
    // the fallback kills the DIRECT child only, so detached descendants
    // may survive. The fix under test is that the Bridge SURVIVES and the
    // run reaches cancelled; a degraded kill must be REPORTED, and the
    // surviving descendants are recorded honestly, not hidden.
    const degradedReported = /killed degraded/.test(stderr);
    if (alive && run && run.status === 'cancelled' && (noOrphans || degradedReported)) {
      console.log(`RESULT: FIXED -- the Bridge survived taskkill ENOENT and the run is cancelled${noOrphans ? ', no orphan of the tree' : `; degraded fallback reported; ${orphans.length} detached descendant(s) survived (documented boundary: the fallback covers the direct child only)`}.`);
      verdict = 0;
    } else {
      console.log(`RESULT: NOT FIXED -- alive=${alive} run=${run?.status ?? 'unreadable'} orphans=${orphans.length} degradedReported=${degradedReported}`);
      verdict = 1;
    }
  }
} catch (e) {
  console.log(`RESULT: PROBE ERROR -- ${e.message}`);
  verdict = 1;
} finally {
  for (const p of enginePids) killTreeHard(p.pid);
  await stopBridge(bridge);
  try { fs.rmSync(fx.dir, { recursive: true, force: true }); } catch { /* leave for inspection */ }
}
process.exit(verdict);