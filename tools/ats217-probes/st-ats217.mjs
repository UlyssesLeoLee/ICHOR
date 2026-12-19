#!/usr/bin/env node
/**
 * ATS-217: the ST bench of the 500-case index performance and the concurrent
 * run consistency, against the REAL Bridge.
 *
 * Design (committed first): docs/42-ATS217-INDEX-PERF.md
 *
 *   node tools/ats217-probes/st-ats217.mjs [--repo <root>] [--work <scratch>]
 *        [--modules <node_modules>] [--server-root <serverDir>]
 *        [--only perf|concurrency|all] [--json <out.json>]
 *
 * WHAT IS ASSERTED
 *   PERF-INDEX-BUDGET        the Bridge's own index path (default STATIC
 *                            discovery) answers 500 cases within 3000 ms,
 *                            cold AND hot (max of 10 hot samples).
 *   CONCURRENCY-NO-OVERLAP   4 concurrent runs of 4 independent projects on
 *                            ONE Bridge: UIDs, event sequences and statuses
 *                            do not overlap (design §3 C1/C2/C3).
 *
 * The AUTHORITATIVE discovery (the project's own `playwright test --list`
 * subprocess) is measured and recorded as INFORMATIONAL numbers -- engine
 * subprocess time, not the budgeted Bridge index path. The numbers are
 * reported as they are, never adjusted.
 *
 * NEGATIVE CONTROLS: --server-root points at a MUTATED COPY of server/
 * (tools/ats217-probes/mutate-server.mjs). The real tree is never edited.
 *
 * Output: human-readable verdict lines, then a machine-readable JSON block
 * between `--- ST-JSON-BEGIN ---` and `--- ST-JSON-END ---` (also written to
 * --json). Exit code = number of failed assertions (2 = setup refusal).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  BUDGET_MS, hardwareBaseline, findPlaywrightModules, write500Fixture,
  startBridge, stats, timedGet, evaluatePerf, evaluateConcurrency, TERMINAL,
} from './lib-ats217.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const REPO = path.resolve(arg('repo', path.resolve(HERE, '..', '..')));
const SERVER = path.resolve(arg('server-root', path.join(REPO, 'server')));
const ONLY = arg('only', 'all');
const JSON_OUT = arg('json', null);
const MODULES = arg('modules', null) ?? findPlaywrightModules(REPO);
const WORK = fs.mkdtempSync(path.join(path.resolve(arg('work', os.tmpdir())), 'ats217-st-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let commit = 'unknown';
try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* not a checkout */ }

const hardware = hardwareBaseline();
console.log(`ATS-217 ST bench`);
console.log(`commit   : ${commit}`);
console.log(`server   : ${SERVER}${SERVER === path.join(REPO, 'server') ? ' (the real tree)' : ' (MUTATED COPY)'}`);
console.log(`hardware : ${JSON.stringify(hardware)}`);
console.log(`modules  : ${MODULES ?? 'NOT REACHABLE (authoritative + concurrency will be skipped)'}`);
console.log('');

const report = {
  schema: 'ats217-st/1',
  commit,
  serverRoot: SERVER,
  hardware,
  fixture: { files: 50, casesPerFile: 10, total: 500, source: 'ATS-214 generation (tools/ats214-probes/st-ats214.mjs), distinct bodies' },
  modules: MODULES,
  perf: null,
  concurrency: null,
};
let failures = 0;
const verdict = (name, ok, facts) => {
  if (!ok) failures++;
  console.log(`ASSERT ${name}: ${ok ? 'PASS' : 'FAIL'} ${facts}`);
};

/* ------------------------------------------------------------------ */
/* PERF: the Bridge index path, cold and hot                           */
/* ------------------------------------------------------------------ */
async function runPerf() {
  const fixture = path.join(WORK, 'p500');
  write500Fixture(fixture, MODULES);
  const bridge = await startBridge({ repoRoot: REPO, serverRoot: SERVER, dataDir: path.join(WORK, 'data-perf') });
  try {
    const [rs, pj] = await bridge.api('/api/projects', 'POST', { path: fixture });
    if (rs !== 201) throw new Error(`project registration failed: ${rs} ${JSON.stringify(pj)}`);
    const id = pj.project.id;
    const ep = `/api/projects/${id}/tests`;

    const cold = await timedGet(bridge.api, ep);
    const hotRuns = [];
    for (let i = 0; i < 10; i++) hotRuns.push(await timedGet(bridge.api, ep));
    const hot = stats(hotRuns.map((r) => r.ms));
    const hotCounts = hotRuns.map((r) => r.count);
    const perf = evaluatePerf({ cold, hot, hotCounts });

    console.log(`static cold: ${cold.ms}ms (status=${cold.status}, cases=${cold.count}, discovery=${cold.discovery})`);
    console.log(`static hot : n=${hot.n} p50=${hot.p50}ms p95=${hot.p95}ms max=${hot.max}ms samples=${JSON.stringify(hot.samples)}`);

    let authoritative = null;
    if (MODULES) {
      const [ts] = await bridge.api(`/api/projects/${id}/trust`, 'POST', { trust: 'trusted' });
      if (ts !== 200) throw new Error(`trust grant failed: ${ts}`);
      const aCold = await timedGet(bridge.api, ep);
      const aHotRuns = [];
      for (let i = 0; i < 3; i++) aHotRuns.push(await timedGet(bridge.api, ep));
      const aHot = stats(aHotRuns.map((r) => r.ms));
      authoritative = {
        informational: true,
        cold: { ms: aCold.ms, status: aCold.status, count: aCold.count, discovery: aCold.discovery, outcome: aCold.outcome },
        hot: aHot,
        hotOutcomes: aHotRuns.map((r) => r.outcome),
        note: 'engine subprocess time (the project\'s own playwright test --list); recorded, not budgeted',
      };
      console.log(`INFO AUTHORITATIVE-DISCOVERY: cold=${aCold.ms}ms hot[p50=${aHot.p50}ms p95=${aHot.p95}ms max=${aHot.max}ms n=${aHot.n}] outcome=${aCold.outcome} (informational)`);
    } else {
      console.log('INFO AUTHORITATIVE-DISCOVERY: SKIPPED (the real @playwright/test could not be reached)');
    }

    report.perf = {
      budgetMs: BUDGET_MS,
      budgetScope: 'the Bridge index path: default STATIC discovery, cold and hot max',
      static: { cold: { ms: cold.ms, status: cold.status, count: cold.count }, hot, hotCounts },
      authoritative,
      assertion: perf.ok ? 'PASS' : 'FAIL',
    };
    verdict('PERF-INDEX-BUDGET', perf.ok,
      `cold=${cold.ms}ms hot[p50=${hot.p50}ms p95=${hot.p95}ms max=${hot.max}ms n=${hot.n}] cases=${cold.count} budget=${BUDGET_MS}ms`);
  } finally {
    await bridge.kill();
  }
}

/* ------------------------------------------------------------------ */
/* CONCURRENCY: 4 projects, 4 simultaneous runs, one Bridge            */
/* ------------------------------------------------------------------ */
async function runConcurrency() {
  if (!MODULES) {
    console.log('ASSERT CONCURRENCY-NO-OVERLAP: SKIPPED (the real @playwright/test could not be reached; concurrent runs need the real engine)');
    report.concurrency = { assertion: 'SKIPPED', reason: 'the real @playwright/test could not be reached' };
    return 'skipped';
  }
  const N = 4;
  const fixtures = [];
  for (let i = 0; i < N; i++) {
    const root = path.join(WORK, `conc-${i}`);
    // 400ms per case gives each run a real duration (~6s with engine
    // startup) so the four runs genuinely overlap and the overlap is
    // observable; bodies stay distinct, so UIDs stay stable.
    write500Fixture(root, MODULES, { bodyDelayMs: 400 });
    fixtures.push(root);
  }
  const bridge = await startBridge({ repoRoot: REPO, serverRoot: SERVER, dataDir: path.join(WORK, 'data-conc') });
  try {
    const projects = [];
    for (const root of fixtures) {
      const [rs, pj] = await bridge.api('/api/projects', 'POST', { path: root });
      if (rs !== 201) throw new Error(`project registration failed: ${rs} ${JSON.stringify(pj)}`);
      const id = pj.project.id;
      const [, cat] = await bridge.api(`/api/projects/${id}/tests`);
      const catalogUids = cat.tests.map((t) => t.uid);
      const picked = cat.tests.filter((t) => t.file === 'tests/m00.spec.ts').map((t) => t.uid);
      if (picked.length !== 10) throw new Error(`expected 10 cases in m00, got ${picked.length}`);
      projects.push({ id, catalogUids, picked });
    }
    // The first run starts alone so the guard is probed while it is
    // DEFINITELY running; the other three then start concurrently with it.
    const first = await bridge.api(`/api/projects/${projects[0].id}/run`, 'POST', { selection: projects[0].picked });
    if (first[0] !== 202) throw new Error(`run submission failed: ${first[0]} ${JSON.stringify(first[1])}`);
    const guard = await bridge.api(`/api/projects/${projects[0].id}/run`, 'POST', { selection: projects[0].picked });
    const rest = await Promise.all(projects.slice(1).map((p) => bridge.api(`/api/projects/${p.id}/run`, 'POST', { selection: p.picked })));
    for (const [s, j] of rest) if (s !== 202) throw new Error(`run submission failed: ${s} ${JSON.stringify(j)}`);
    const submitted = [first, ...rest];

    // Poll ALL runs together; the observed overlap is a measurement.
    const runs = submitted.map((s) => s[1].run);
    let maxConcurrentRunning = 0;
    for (let t = 0; t < 360; t++) {
      const fresh = await Promise.all(runs.map((r) => bridge.api(`/api/runs/${r.id}`)));
      for (let i = 0; i < N; i++) runs[i] = fresh[i][1].run;
      maxConcurrentRunning = Math.max(maxConcurrentRunning, runs.filter((r) => r.status === 'running').length);
      if (runs.every((r) => TERMINAL.includes(r.status))) break;
      await sleep(500);
    }
    console.log(`max concurrent 'running' observed: ${maxConcurrentRunning}`);
    const entries = [];
    for (let i = 0; i < N; i++) {
      const run = runs[i];
      const [, replay] = await bridge.api(`/api/runs/${run.id}/replay`);
      entries.push({ projectId: projects[i].id, catalogUids: projects[i].catalogUids, run, replay });
      console.log(`run ${i}: id=${run.id} seq=${run.seq} status=${run.status} attempts=${(run.attempts ?? []).length} events=${(run.events ?? []).length} gaps=${JSON.stringify(replay.gaps)} duplicates=${JSON.stringify(replay.duplicates)}`);
    }
    const verdictC = evaluateConcurrency({ entries, guard, maxConcurrentRunning });
    report.concurrency = {
      projects: N,
      maxConcurrentRunning,
      runs: entries.map((e) => ({
        projectId: e.projectId, runId: e.run.id, seq: e.run.seq, status: e.run.status,
        attempts: (e.run.attempts ?? []).length,
        eventSeqs: (e.run.events ?? []).map((x) => x.seq),
        replay: { agrees: e.replay.agrees, valid: e.replay.valid, gaps: e.replay.gaps, duplicates: e.replay.duplicates, unsequenced: e.replay.unsequenced },
      })),
      guard: { status: guard[0], error: guard[1]?.error ?? null },
      checks: verdictC.checks,
      details: verdictC.details,
      assertion: verdictC.ok ? 'PASS' : 'FAIL',
    };
    verdict('CONCURRENCY-NO-OVERLAP', verdictC.ok,
      `runs=${N} checks=${JSON.stringify(verdictC.checks)}${verdictC.details.length ? ' details=' + JSON.stringify(verdictC.details) : ''}`);
  } finally {
    await bridge.kill();
  }
  return 'done';
}

try {
  if (ONLY === 'perf' || ONLY === 'all') await runPerf();
  let concResult = null;
  if (ONLY === 'concurrency' || ONLY === 'all') concResult = await runConcurrency();
  if (ONLY === 'concurrency' && concResult === 'skipped') {
    console.error('FATAL: --only concurrency requires the real @playwright/test');
    process.exit(2);
  }
} catch (e) {
  console.error(`FATAL: ${e.stack ?? e}`);
  process.exit(2);
}

const json = JSON.stringify(report, null, 2);
if (JSON_OUT) {
  fs.mkdirSync(path.dirname(path.resolve(JSON_OUT)), { recursive: true });
  fs.writeFileSync(JSON_OUT, json);
  console.log(`json written: ${path.resolve(JSON_OUT)}`);
}
console.log('--- ST-JSON-BEGIN ---');
console.log(json);
console.log('--- ST-JSON-END ---');
console.log('');
console.log(`RESULT: ${failures} failed assertion(s)`);
try { fs.rmSync(WORK, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* best effort */ }
process.exit(failures);