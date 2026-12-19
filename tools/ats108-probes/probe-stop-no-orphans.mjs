/**
 * ATS-108 probe -- "no orphan after stop" on the REAL Bridge /stop path.
 *
 * A hold-mode run forms a real three-level node tree (engine -> child ->
 * grandchild, the lower two DETACHED so they would survive a partial kill
 * in this sandbox). The run is stopped over HTTP while the Bridge keeps
 * running; the acceptance is that NO process of the tree survives, the run
 * ends `cancelled`, and the event stream replays to the same status.
 *
 * This is the node-tree measurement. The REAL-BROWSER orphan item needs
 * the Playwright CLI + browsers; when they are absent it is recorded as
 * environment-blocked, not claimed (background: docs/evidence/ATS-107/).
 *
 * --server PATH runs against a COPY of index.mjs (wiring verification).
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  ROOT, makeFixture, startBridge, ready, api, session, waitRun,
  pidAlive, readPids, killTreeHard, stopBridge, freePort,
} from './lib-harness.mjs';

const argv = process.argv.slice(2);
const si = argv.indexOf('--server');
const serverEntry = si >= 0 ? path.resolve(argv[si + 1]) : path.join(ROOT, 'server', 'index.mjs');

console.log('# probe: no orphan of the engine tree after POST /stop');
console.log(`# server entry: ${serverEntry}`);
console.log(`# node ${process.version} platform ${process.platform}`);

const fx = makeFixture('ats108-stop-');
const port = await freePort();
let bridge = null;
let verdict = 1;
try {
  bridge = startBridge({ port, dataDir: fx.data, serverEntry });
  if (!(await ready(port))) throw new Error('the bridge did not boot');
  const token = await session(port);
  const [, proj] = await api(port, token, '/api/projects', 'POST', { path: fx.project });
  const [code, body] = await api(port, token, `/api/projects/${proj.project.id}/run`, 'POST', { file: 'tests/pass.spec.ts' });
  if (code !== 202) throw new Error(`run refused: ${code} ${JSON.stringify(body)}`);
  const runId = body.run.id;
  await waitRun(port, token, runId, ['running']);
  for (let i = 0; i < 100 && readPids(fx.pidsFile).length < 3; i++) await new Promise((r) => setTimeout(r, 50));
  const pids = readPids(fx.pidsFile);
  console.log(`# tree pids: ${JSON.stringify(pids)}`);
  if (pids.length < 3) throw new Error('the hold-mode tree did not form');
  const [stopCode, stopBody] = await api(port, token, `/api/runs/${runId}/stop`, 'POST');
  console.log(`# /stop: ${stopCode} ${JSON.stringify(stopBody)}`);
  const run = await waitRun(port, token, runId, ['cancelled']);
  // Give the tree a moment to die, then measure.
  let orphans = pids.filter((p) => pidAlive(p.pid));
  for (let i = 0; i < 40 && orphans.length; i++) {
    await new Promise((r) => setTimeout(r, 100));
    orphans = pids.filter((p) => pidAlive(p.pid));
  }
  const [, replay] = await api(port, token, `/api/runs/${runId}/replay`);
  console.log(`# run status: ${run.status}; orphans: ${JSON.stringify(orphans)}; replay.agrees=${replay?.agrees}`);
  const alive = await ready(port, 10);
  if (run.status === 'cancelled' && orphans.length === 0 && replay?.agrees === true && alive) {
    console.log('RESULT: OK -- stopped run is cancelled, the whole tree is gone, the stream replays, the Bridge lives.');
    verdict = 0;
  } else {
    console.log(`RESULT: FAILED -- cancelled=${run.status === 'cancelled'} orphans=${orphans.length} agrees=${replay?.agrees} bridgeAlive=${alive}`);
    verdict = 1;
  }
} catch (e) {
  console.log(`RESULT: PROBE ERROR -- ${e.message}`);
  verdict = 1;
} finally {
  for (const p of readPids(fx.pidsFile)) killTreeHard(p.pid);
  await stopBridge(bridge);
  try { fs.rmSync(fx.dir, { recursive: true, force: true }); } catch { /* inspect */ }
}
process.exit(verdict);