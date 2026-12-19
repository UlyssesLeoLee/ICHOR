/**
 * ATS-108 IT -- cancel / restart recovery / idempotence over a REAL Bridge.
 *
 * Pattern: tests/ats218-bridge.test.mjs / tests/security-api.test.mjs --
 * freePort() + ATS_DATA_DIR isolation + ATS_PORT, 20s boot window, cleanup
 * in a final test. The engine is the ATS-209 CLI-double pattern extended
 * to a HOLD mode that forms a real three-level node tree (the harness in
 * tools/ats108-probes/lib-harness.mjs). The real-browser orphan item is
 * environment-blocked (no Playwright CLI/browsers in this tree) and is
 * recorded as such, not claimed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  makeFixture, startBridge, ready, api, session, waitRun,
  pidAlive, readPids, killTreeHard, stopBridge, freePort,
} from '../tools/ats108-probes/lib-harness.mjs';

const fixtures = [];
const bridges = [];
function fx(prefix, opts) { const f = makeFixture(prefix, opts); fixtures.push(f); return f; }
function bridge(opts) { const b = startBridge(opts); bridges.push(b); return b; }
async function boot(b, port) { assert.ok(await ready(port), 'the bridge must boot within the 20s window'); return session(port); }
function eventsFile(data, runId) { return path.join(data, 'runs', runId, 'events.jsonl'); }

/* ---- scenario 1: /stop kills the tree; repeated stop is side-effect-free ---- */
const s1 = fx('ats108-it-stop-');
const port1 = await freePort();
let b1 = null, t1 = null, run1 = null, run1Events = null;

test('IT-108-B01: POST /stop ends the run cancelled with NO orphan of the real tree', async () => {
  b1 = bridge({ port: port1, dataDir: s1.data });
  t1 = await boot(b1, port1);
  const [, proj] = await api(port1, t1, '/api/projects', 'POST', { path: s1.project });
  const [code, body] = await api(port1, t1, `/api/projects/${proj.project.id}/run`, 'POST', { file: 'tests/pass.spec.ts' });
  assert.equal(code, 202);
  run1 = body.run.id;
  await waitRun(port1, t1, run1, ['running']);
  for (let i = 0; i < 100 && readPids(s1.pidsFile).length < 3; i++) await new Promise((r) => setTimeout(r, 50));
  const pids = readPids(s1.pidsFile);
  assert.equal(pids.length, 3, 'the hold-mode tree must form');
  const [stopCode] = await api(port1, t1, `/api/runs/${run1}/stop`, 'POST');
  assert.equal(stopCode, 200);
  const run = await waitRun(port1, t1, run1, ['cancelled']);
  assert.equal(run.status, 'cancelled');
  let orphans = pids.filter((p) => pidAlive(p.pid));
  for (let i = 0; i < 40 && orphans.length; i++) { await new Promise((r) => setTimeout(r, 100)); orphans = pids.filter((p) => pidAlive(p.pid)); }
  assert.deepEqual(orphans, [], 'no process of the engine tree may survive the stop');
  const [, replay] = await api(port1, t1, `/api/runs/${run1}/replay`);
  assert.equal(replay.agrees, true);
  assert.ok(await ready(port1, 10), 'the Bridge itself must survive the stop');
  run1Events = fs.readFileSync(eventsFile(s1.data, run1));
});

test('IT-108-B02: a SECOND stop on the cancelled run is refused with zero side effects (idempotent)', async () => {
  const [code, body] = await api(port1, t1, `/api/runs/${run1}/stop`, 'POST');
  assert.equal(code, 400);
  assert.equal(body.error, 'RUN_NOT_ACTIVE');
  const [, after] = await api(port1, t1, `/api/runs/${run1}`);
  assert.equal(after.run.status, 'cancelled');
  assert.deepEqual(fs.readFileSync(eventsFile(s1.data, run1)), run1Events, 'no event may be appended by a repeated stop');
});

/* ---- scenario 2: stop on a PASSED run is refused with zero side effects ---- */
const s2 = fx('ats108-it-passed-', { hold: false });
const port2 = await freePort();
let b2 = null, t2 = null, run2 = null, run2Events = null;

test('IT-108-B03: stop on a terminal PASSED run refuses and changes nothing', async () => {
  b2 = bridge({ port: port2, dataDir: s2.data });
  t2 = await boot(b2, port2);
  const [, proj] = await api(port2, t2, '/api/projects', 'POST', { path: s2.project });
  const [, body] = await api(port2, t2, `/api/projects/${proj.project.id}/run`, 'POST', { file: 'tests/pass.spec.ts' });
  run2 = body.run.id;
  await waitRun(port2, t2, run2, ['passed']);
  run2Events = fs.readFileSync(eventsFile(s2.data, run2));
  const [code, err] = await api(port2, t2, `/api/runs/${run2}/stop`, 'POST');
  assert.equal(code, 400);
  assert.equal(err.error, 'RUN_NOT_ACTIVE');
  assert.deepEqual(fs.readFileSync(eventsFile(s2.data, run2)), run2Events);
  const [, after] = await api(port2, t2, `/api/runs/${run2}`);
  assert.equal(after.run.status, 'passed');
});

/* ---- scenario 3: crash + restart recovery (running AND cancelling), history intact ---- */
const quick = fx('ats108-it-quick-', { hold: false });
const hold = fx('ats108-it-hold-');
const data3 = quick.data;
const port3a = await freePort();
const port3b = await freePort();
const port3c = await freePort();
let b3a = null, b3b = null, b3c = null;
let doneId = null, doneSnapshot = null, holdId = null;

test('IT-108-B04: a crash while running recovers to interrupted on restart, history byte-intact', async () => {
  b3a = bridge({ port: port3a, dataDir: data3 });
  const t = await boot(b3a, port3a);
  const [, pq] = await api(port3a, t, '/api/projects', 'POST', { path: quick.project });
  const [, ph] = await api(port3a, t, '/api/projects', 'POST', { path: hold.project });
  const [, qr] = await api(port3a, t, `/api/projects/${pq.project.id}/run`, 'POST', { file: 'tests/pass.spec.ts' });
  const done = await waitRun(port3a, t, qr.run.id, ['passed']);
  doneId = done.id;
  doneSnapshot = {
    summary: JSON.stringify(done.summary),
    artifacts: JSON.stringify(done.artifacts),
    events: fs.readFileSync(eventsFile(data3, doneId)),
  };
  const [, hr] = await api(port3a, t, `/api/projects/${ph.project.id}/run`, 'POST', { file: 'tests/pass.spec.ts' });
  holdId = hr.run.id;
  await waitRun(port3a, t, holdId, ['running']);
  for (let i = 0; i < 100 && readPids(hold.pidsFile).length < 3; i++) await new Promise((r) => setTimeout(r, 50));
  // The crash: hard-kill the Bridge while the engine is in flight.
  killTreeHard(b3a.pid);
  await new Promise((r) => { b3a.once('close', r); setTimeout(r, 5000); });
  for (const p of readPids(hold.pidsFile)) killTreeHard(p.pid);
  // The restart.
  b3b = bridge({ port: port3b, dataDir: data3 });
  const t2 = await boot(b3b, port3b);
  const [, after] = await api(port3b, t2, `/api/runs/${holdId}`);
  assert.equal(after.run.status, 'interrupted');
  assert.ok(after.run.finishedAt);
  assert.match(after.run.error, /restarted/i);
  const [, replay] = await api(port3b, t2, `/api/runs/${holdId}/replay`);
  assert.equal(replay.agrees, true);
  const [, quickAfter] = await api(port3b, t2, `/api/runs/${doneId}`);
  assert.equal(quickAfter.run.status, 'passed');
  assert.equal(JSON.stringify(quickAfter.run.summary), doneSnapshot.summary);
  assert.equal(JSON.stringify(quickAfter.run.artifacts), doneSnapshot.artifacts);
  assert.deepEqual(fs.readFileSync(eventsFile(data3, doneId)), doneSnapshot.events, 'the completed history is byte-intact');
});

test('IT-108-B05: a crash mid-CANCEL (seeded cancelling) recovers to interrupted (B-03)', async () => {
  // Seed the exact crash-mid-cancel aftermath into the persisted state:
  // status cancelling, the cancelling event already in log AND state.
  const stateFile = path.join(data3, 'state.json');
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const run = state.runs.find((r) => r.id === holdId);
  assert.ok(run, 'the hold run is in the state');
  const seq = (run.eventSeq || 0) + 1;
  const ev = { seq, at: new Date().toISOString(), type: 'run.cancelling', data: {} };
  fs.appendFileSync(eventsFile(data3, holdId), JSON.stringify(ev) + '\n');
  run.events = [...(run.events || []), ev];
  run.eventSeq = seq;
  run.status = 'cancelling';
  // The restart must see cancelling, not interrupted: reset the recovery
  // outcome of B04 by rewinding the interrupted event the restart wrote.
  const lines = fs.readFileSync(eventsFile(data3, holdId), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const withoutInterrupted = lines.filter((e) => e.type !== 'run.interrupted');
  fs.writeFileSync(eventsFile(data3, holdId), withoutInterrupted.map((e) => JSON.stringify(e)).join('\n') + '\n');
  run.events = withoutInterrupted;
  run.eventSeq = withoutInterrupted[withoutInterrupted.length - 1].seq;
  run.finishedAt = null;
  run.error = null;
  fs.writeFileSync(stateFile, JSON.stringify(state));
  await stopBridge(b3b);
  b3c = bridge({ port: port3c, dataDir: data3 });
  const t = await boot(b3c, port3c);
  const [, after] = await api(port3c, t, `/api/runs/${holdId}`);
  assert.equal(after.run.status, 'interrupted', 'cancelling MUST be in the recovery set (B-03)');
  const [, replay] = await api(port3c, t, `/api/runs/${holdId}/replay`);
  assert.equal(replay.agrees, true);
  assert.equal(replay.valid, true);
});

test('IT-108-B06: a SECOND restart is idempotent -- no new events, status stable', async () => {
  const before = fs.readFileSync(eventsFile(data3, holdId));
  const port = await freePort();
  await stopBridge(b3c);
  const b = bridge({ port, dataDir: data3 });
  try {
    const t = await boot(b, port);
    const [, after] = await api(port, t, `/api/runs/${holdId}`);
    assert.equal(after.run.status, 'interrupted');
    assert.deepEqual(fs.readFileSync(eventsFile(data3, holdId)), before, 'a repeated recovery appends nothing');
    const [, quickAfter] = await api(port, t, `/api/runs/${doneId}`);
    assert.equal(quickAfter.run.status, 'passed');
    assert.deepEqual(fs.readFileSync(eventsFile(data3, doneId)), doneSnapshot.events);
  } finally {
    await stopBridge(b);
  }
});

test('IT-108-B99: cleanup -- stop every bridge, kill every tree, remove the temp dirs', async () => {
  for (const f of fixtures) for (const p of readPids(f.pidsFile)) killTreeHard(p.pid);
  for (const b of bridges) await stopBridge(b);
  for (const f of fixtures) { try { fs.rmSync(f.dir, { recursive: true, force: true }); } catch { /* leave for inspection */ } }
});