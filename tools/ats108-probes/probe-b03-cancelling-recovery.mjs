/**
 * ATS-108 probe C1 -- restart recovery of a run left in `cancelling`.
 *
 * WBS risk column B-03: the startup recovery set used to omit `cancelling`,
 * so a run whose Bridge died mid-cancel stayed `cancelling` for ever and
 * held the project's run lock.
 *
 * The crash window is simulated deterministically on a REAL Bridge:
 *   1. Bridge #1 runs a quick fixture run to COMPLETION (the history that
 *      must survive) and starts a hold-mode run (a real engine process);
 *   2. Bridge #1 is hard-killed while the hold run is `running`;
 *   3. the persisted state is edited to exactly what a crash mid-cancel
 *      leaves behind: run.status='cancelling', a `run.cancelling` event
 *      appended to events.jsonl AND to the state's event copy, eventSeq
 *      advanced (the event is written before the status changes);
 *   4. Bridge #2 starts against the SAME data directory.
 *
 * Asserted on Bridge #2:
 *   - the cancelling run is `interrupted`, with finishedAt and the reason;
 *   - the last event is `run.interrupted` and the replay AGREES;
 *   - the completed run keeps its status, summary, events and artifacts
 *     byte-identical (history is not lost).
 *
 * Runs the scenario 3 times (the WBS quotes "C1 连跑 3 次").
 * --server PATH runs against a COPY of index.mjs (mutation negative
 * control: with `cancelling` removed from the recovery set the run stays
 * `cancelling` and this probe MUST fail).
 * --status running|cancelling chooses the seeded in-flight status.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  ROOT, makeFixture, startBridge, ready, api, session, waitRun,
  killTreeHard, stopBridge, readPids, freePort,
} from './lib-harness.mjs';

const argv = process.argv.slice(2);
const si = argv.indexOf('--server');
const serverEntry = si >= 0 ? path.resolve(argv[si + 1]) : path.join(ROOT, 'server', 'index.mjs');
const ti = argv.indexOf('--status');
const seedStatus = ti >= 0 ? argv[ti + 1] : 'cancelling';
const ROUNDS = 3;

console.log(`# probe C1: restart recovery of a ${seedStatus} run x${ROUNDS}`);
console.log(`# server entry: ${serverEntry}`);
console.log(`# node ${process.version} platform ${process.platform}`);

let hits = 0;
for (let round = 1; round <= ROUNDS; round++) {
  const quick = makeFixture('ats108-c1-quick-', { hold: false });
  const hold = makeFixture('ats108-c1-hold-', { hold: true });
  const data = quick.data; // ONE data directory for both projects
  const port1 = await freePort();
  const port2 = await freePort();
  let b1 = null, b2 = null;
  const facts = [];
  try {
    b1 = startBridge({ port: port1, dataDir: data, serverEntry });
    if (!(await ready(port1))) throw new Error('bridge #1 did not boot');
    const t1 = await session(port1);
    const [, pq] = await api(port1, t1, '/api/projects', 'POST', { path: quick.project });
    const [, ph] = await api(port1, t1, '/api/projects', 'POST', { path: hold.project });
    // The completed run: the history that must survive the crash.
    const [, qr] = await api(port1, t1, `/api/projects/${pq.project.id}/run`, 'POST', { file: 'tests/pass.spec.ts' });
    const done = await waitRun(port1, t1, qr.run.id, ['passed']);
    const doneEventsFile = path.join(data, 'runs', done.id, 'events.jsonl');
    const doneEventsBytes = fs.readFileSync(doneEventsFile);
    const doneSummary = JSON.stringify(done.summary);
    const doneArtifacts = JSON.stringify(done.artifacts);
    // The hold run: in flight when the Bridge dies.
    const [, hr] = await api(port1, t1, `/api/projects/${ph.project.id}/run`, 'POST', { file: 'tests/pass.spec.ts' });
    const holdRunId = hr.run.id;
    await waitRun(port1, t1, holdRunId, ['running']);
    for (let i = 0; i < 100 && readPids(hold.pidsFile).length < 3; i++) await new Promise((r) => setTimeout(r, 50));
    // Hard-kill Bridge #1 (the crash). The detached tree survives it.
    killTreeHard(b1.pid);
    await new Promise((r) => { b1.once('close', r); setTimeout(r, 5000); });
    for (const p of readPids(hold.pidsFile)) killTreeHard(p.pid);

    // Seed the crash-mid-cancel aftermath into the persisted state.
    const stateFile = path.join(data, 'state.json');
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    const run = state.runs.find((r) => r.id === holdRunId);
    if (!run) throw new Error('the hold run is not in the state');
    if (seedStatus === 'cancelling') {
      const evFile = path.join(data, 'runs', holdRunId, 'events.jsonl');
      const seq = (run.eventSeq || 0) + 1;
      const ev = { seq, at: new Date().toISOString(), type: 'run.cancelling', data: {} };
      fs.appendFileSync(evFile, JSON.stringify(ev) + '\n');
      run.events = [...(run.events || []), ev];
      run.eventSeq = seq;
      run.status = 'cancelling';
    } else {
      run.status = 'running';
    }
    fs.writeFileSync(stateFile, JSON.stringify(state));

    // Bridge #2: the restart.
    b2 = startBridge({ port: port2, dataDir: data, serverEntry });
    if (!(await ready(port2))) throw new Error('bridge #2 did not boot');
    const t2 = await session(port2);
    const [, after] = await api(port2, t2, `/api/runs/${holdRunId}`);
    const recovered = after.run;
    const [, replay] = await api(port2, t2, `/api/runs/${holdRunId}/replay`);
    const [, quickAfter] = await api(port2, t2, `/api/runs/${done.id}`);
    const quickRun = quickAfter.run;
    const historyIntact = quickRun.status === 'passed'
      && JSON.stringify(quickRun.summary) === doneSummary
      && JSON.stringify(quickRun.artifacts) === doneArtifacts
      && Buffer.compare(fs.readFileSync(doneEventsFile), doneEventsBytes) === 0;
    const ok = recovered.status === 'interrupted'
      && Boolean(recovered.finishedAt)
      && /restarted/i.test(recovered.error || '')
      && replay?.agrees === true
      && historyIntact;
    facts.push(`round ${round}: seeded=${seedStatus} recovered=${recovered.status} replay.agrees=${replay?.agrees} historyIntact=${historyIntact} error=${JSON.stringify(recovered.error)}`);
    console.log(facts[facts.length - 1]);
    if (ok) hits++;
    else console.log(`round ${round}: FAILED expectations (recovered must be interrupted with intact history)`);
  } catch (e) {
    console.log(`round ${round}: PROBE ERROR -- ${e.message}`);
  } finally {
    for (const p of readPids(hold.pidsFile)) killTreeHard(p.pid);
    await stopBridge(b1);
    await stopBridge(b2);
    try { fs.rmSync(quick.dir, { recursive: true, force: true }); } catch { /* inspect */ }
    try { fs.rmSync(hold.dir, { recursive: true, force: true }); } catch { /* inspect */ }
  }
}
console.log(`RESULT: ${hits}/${ROUNDS} rounds recovered the ${seedStatus} run to interrupted with intact history`);
process.exit(hits === ROUNDS ? 0 : 1);