/**
 * ATS-217: concurrent run consistency over the REAL Bridge.
 *
 * Design: docs/42-ATS217-INDEX-PERF.md (§3). The Bridge refuses a second run
 * of the SAME busy project (409 PROJECT_ALREADY_RUNNING), so concurrency is
 * exercised as FOUR independent projects (each its own copy of the ATS-214
 * 500-case fixture, its own git repo) running ONE run each AT THE SAME TIME
 * on ONE Bridge. The criteria:
 *
 *   C1 UID      run ids distinct; selections inside own catalogue and
 *               pairwise disjoint; attempts inside own selection;
 *   C2 seq      first run of each project seq=1; every event stream is
 *               exactly 1..N (no gaps/duplicates/unsequenced); (runId,seq)
 *               unique; state events match the durable log;
 *   C3 status   every run ends 'passed'; replay agrees and is valid; the
 *               same-project guard refuses the second run with 409.
 *
 * The runs need the REAL engine: when no @playwright/test is reachable the
 * tests SKIP with a reason -- never a false pass.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  findPlaywrightModules, write500Fixture, startBridge, evaluateConcurrency, TERMINAL,
} from '../tools/ats217-probes/lib-ats217.mjs';

const root = path.resolve(import.meta.dirname, '..');
const MODULES = findPlaywrightModules(root);
const SKIP = MODULES ? false : 'the real @playwright/test could not be reached (set ATS217_PLAYWRIGHT_MODULES)';
const N = 4;
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'ats217-conc-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bridge, projects, submitted, guard, entries;

test('ST-ATS217-CONC-SETUP: 4 projects of 500 cases on one bridge', { skip: SKIP }, async () => {
  bridge = await startBridge({ repoRoot: root, serverRoot: path.join(root, 'server'), dataDir: path.join(data, 'state') });
  projects = [];
  for (let i = 0; i < N; i++) {
    const fixture = path.join(data, `p500-${i}`);
    write500Fixture(fixture, MODULES, { bodyDelayMs: 400 });
    const [status, body] = await bridge.api('/api/projects', 'POST', { path: fixture });
    assert.equal(status, 201);
    const id = body.project.id;
    const [, cat] = await bridge.api(`/api/projects/${id}/tests`);
    assert.equal(cat.tests.length, 500);
    const picked = cat.tests.filter((t) => t.file === 'tests/m00.spec.ts').map((t) => t.uid);
    assert.equal(picked.length, 10);
    projects.push({ id, catalogUids: cat.tests.map((t) => t.uid), picked });
  }
});

test('ST-ATS217-CONC-SUBMIT: 4 simultaneous runs; the busy-project guard refuses a 5th', { skip: SKIP }, async () => {
  // The first run starts alone so the guard can be probed while it is
  // DEFINITELY still running (a trivial run can finish in a few seconds; a
  // guard submitted after all four could land on an already-finished run).
  const first = await bridge.api(`/api/projects/${projects[0].id}/run`, 'POST', { selection: projects[0].picked });
  assert.equal(first[0], 202);
  guard = await bridge.api(`/api/projects/${projects[0].id}/run`, 'POST', { selection: projects[0].picked });
  assert.equal(guard[0], 409);
  assert.equal(guard[1].error, 'PROJECT_ALREADY_RUNNING');
  // The other three start concurrently with the first: four runs in flight.
  const rest = await Promise.all(projects.slice(1).map((p) => bridge.api(`/api/projects/${p.id}/run`, 'POST', { selection: p.picked })));
  for (const [s] of rest) assert.equal(s, 202);
  submitted = [first, ...rest];
});

test('ST-ATS217-CONC-C1C2C3: uid / sequence / status do not overlap', { skip: SKIP }, async () => {
  // Poll ALL runs together so the observed overlap is a measurement, not an
  // assumption: at least two runs must be 'running' at the same tick.
  const runs = submitted.map((s) => s[1].run);
  let maxConcurrentRunning = 0;
  for (let t = 0; t < 360; t++) {
    const fresh = await Promise.all(runs.map((r) => bridge.api(`/api/runs/${r.id}`)));
    for (let i = 0; i < N; i++) runs[i] = fresh[i][1].run;
    const runningNow = runs.filter((r) => r.status === 'running').length;
    maxConcurrentRunning = Math.max(maxConcurrentRunning, runningNow);
    if (runs.every((r) => TERMINAL.includes(r.status))) break;
    await sleep(500);
  }
  console.log(`max concurrent 'running' observed: ${maxConcurrentRunning}`);
  entries = [];
  for (let i = 0; i < N; i++) {
    const run = runs[i];
    const [, replay] = await bridge.api(`/api/runs/${run.id}/replay`);
    entries.push({ projectId: projects[i].id, catalogUids: projects[i].catalogUids, run, replay });
    console.log(`run ${i}: id=${run.id} seq=${run.seq} status=${run.status} attempts=${(run.attempts ?? []).length} gaps=${JSON.stringify(replay.gaps)} duplicates=${JSON.stringify(replay.duplicates)}`);
  }
  const verdict = evaluateConcurrency({ entries, guard, maxConcurrentRunning });
  assert.equal(verdict.ok, true, `concurrency checks failed: ${JSON.stringify(verdict.details)}`);
  for (const e of entries) {
    assert.equal(e.run.status, 'passed');
    assert.equal(e.run.seq, 1);
    assert.equal(e.replay.agrees, true);
    assert.equal(e.replay.valid, true);
    assert.deepEqual(e.replay.gaps, []);
    assert.deepEqual(e.replay.duplicates, []);
    assert.deepEqual(e.replay.unsequenced, []);
    assert.equal((e.run.attempts ?? []).length, 10);
  }
});

test.after(async () => {
  if (bridge) await bridge.kill();
  try { fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* best effort */ }
});