/**
 * ATS-217: the shared helpers of the 500-case index-performance and
 * concurrency-consistency ST.
 *
 * Design: docs/42-ATS217-INDEX-PERF.md (committed BEFORE this implementation).
 *
 * Everything here drives the REAL Bridge (`server/index.mjs`) on a free port
 * with an isolated data directory. The fixture is the ATS-214 500-case
 * fixture (50 files x 10 cases) with DISTINCT bodies, so every case has a
 * stable, resolvable UID.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { freePort } from '../../tests/helpers/free-port.mjs';

export { freePort };

/** The budget, fixed before the run (design §1.2). */
export const BUDGET_MS = 3000;

/** The hardware baseline fields (design §4), from node `os`. */
export function hardwareBaseline() {
  const cpus = os.cpus();
  return {
    platform: os.platform(),
    arch: os.arch(),
    osRelease: os.release(),
    cpuModel: cpus[0]?.model ?? 'unknown',
    cores: cpus.length,
    totalMemGB: Number((os.totalmem() / 1073741824).toFixed(1)),
    node: process.version,
  };
}

/**
 * The real `@playwright/test` the fixture can reach. Candidates follow the
 * ATS-214 convention; the worktree-local scratch install is last. When none
 * is reachable, the authoritative measurement and the concurrency runs are
 * SKIPPED with a reason -- never reported as a pass.
 */
export function findPlaywrightModules(repoRoot) {
  const candidates = [
    process.env.ATS217_PLAYWRIGHT_MODULES,
    path.join(repoRoot, 'examples', 'sample-playwright', 'node_modules'),
    'D:/ICHOR/examples/sample-playwright/node_modules',
    path.join(repoRoot, '.ats217-scratch', 'deps', 'node_modules'),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, '@playwright', 'test', 'cli.js'))) return dir;
  }
  return null;
}

const TAGS = ['@smoke', '@slow', '@api', '@ui', '@regression'];

/**
 * The ATS-214 500-case fixture: 50 files x 10 cases. The bodies are DISTINCT
 * (`await Promise.resolve('nNNN')`) so no case falls back to a provisional
 * ordinal UID (see the ATS-214 probe's note on empty bodies).
 */
export function write500Fixture(root, modules, { bodyDelayMs = 0 } = {}) {
  fs.mkdirSync(path.join(root, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: `fx-${path.basename(root)}`, private: true }));
  fs.writeFileSync(path.join(root, '.gitignore'), 'node_modules/\n');
  fs.writeFileSync(
    path.join(root, 'playwright.config.ts'),
    "import { defineConfig } from '@playwright/test';\nexport default defineConfig({ testDir: './tests', retries: 0, workers: 1, timeout: 60000 });\n"
  );
  for (let f = 0; f < 50; f++) {
    const lines = ["import { test } from '@playwright/test';"];
    for (let c = 0; c < 10; c++) {
      const n = f * 10 + c;
      const tags = [TAGS[n % 5]];
      if (n % 3 === 0) tags.push(TAGS[(n + 2) % 5]);
      // The body stays DISTINCT (the resolve value) so every case keeps a
      // stable UID. The optional sleep only gives concurrent runs a real
      // duration so their overlap is observable; it never makes two bodies
      // identical.
      const delay = bodyDelayMs > 0 ? ` await new Promise((r) => setTimeout(r, ${bodyDelayMs}));` : '';
      lines.push(`test('case ${String(n).padStart(3, '0')} module${f} 登录流程', { tag: ${JSON.stringify(tags)} }, async () => { await Promise.resolve('n${n}');${delay} });`);
    }
    fs.writeFileSync(path.join(root, 'tests', `m${String(f).padStart(2, '0')}.spec.ts`), lines.join('\n') + '\n');
  }
  if (modules) {
    try { fs.symlinkSync(path.resolve(modules), path.join(root, 'node_modules'), 'junction'); } catch { /* reported by the caller */ }
  }
  execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'ignore' });
  execFileSync('git', ['-c', 'user.name=r', '-c', 'user.email=r@x', 'add', '-A'], { cwd: root, stdio: 'ignore' });
  execFileSync('git', ['-c', 'user.name=r', '-c', 'user.email=r@x', 'commit', '-qm', 'fx'], { cwd: root, stdio: 'ignore' });
}

/**
 * Starts the REAL Bridge from `serverRoot` (the repo's `server/` by default;
 * a MUTATED COPY for the negative controls -- the real tree is never edited).
 * The port comes from freePort() and travels via ATS_PORT; the data directory
 * is isolated via ATS_DATA_DIR.
 */
export async function startBridge({ repoRoot, serverRoot, dataDir }) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  fs.mkdirSync(dataDir, { recursive: true });
  const cp = spawn(process.execPath, [path.join(serverRoot, 'index.mjs')], {
    cwd: repoRoot,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: dataDir },
    stdio: 'ignore',
  });
  const kill = async () => {
    if (cp.exitCode !== null) return;
    const exited = new Promise((resolve) => cp.once('exit', resolve));
    try {
      if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(cp.pid), '/T', '/F'], { stdio: 'ignore' });
      else cp.kill('SIGKILL');
    } catch { /* already gone */ }
    try { cp.kill(); } catch { /* already gone */ }
    await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
  };
  for (let i = 0; i < 400; i++) {
    try { if ((await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(2000) })).ok) break; } catch { /* not up yet */ }
    if (cp.exitCode !== null) throw new Error(`the bridge exited early (code ${cp.exitCode})`);
    await new Promise((r) => setTimeout(r, 50));
  }
  const token = (await (await fetch(`${base}/api/session`)).json()).token;
  const api = async (ep, method = 'GET', body) => {
    const r = await fetch(base + ep, {
      method,
      headers: { 'X-ATS-Token': token, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return [r.status, await r.json().catch(() => null)];
  };
  return { cp, base, port, token, api, kill };
}

/** Nearest-rank percentile of an ascending-sorted sample. */
export function percentile(sorted, p) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}

/** {n, p50, p95, max} of a sample list (ms). */
export function stats(samples) {
  const s = samples.slice().sort((a, b) => a - b);
  return { n: s.length, p50: percentile(s, 0.5), p95: percentile(s, 0.95), max: s.length ? s[s.length - 1] : null, samples: s };
}

/** One timed GET: client wall clock around the whole HTTP request. */
export async function timedGet(api, ep) {
  const t0 = performance.now();
  const [status, body] = await api(ep);
  return { ms: Math.round(performance.now() - t0), status, count: body?.tests?.length ?? null, discovery: body?.discovery ?? null, outcome: body?.authoritative?.outcome ?? null, body };
}

/**
 * Load probe (design §1.5). Three signals: (1) the SAME Bridge's trivial
 * /api/health round trip -- it shares the HTTP/event-loop path of the index
 * request but does no file work; (2) a 25ms timer's landing drift; (3) W3
 * addition: a fixed synchronous CPU workload (20k sha256 rounds, ~41-48ms
 * quiescent on the baseline hardware) -- health alone misses a concurrent
 * CPU-heavy build that stretches the synchronous index 15x while the sub-ms
 * endpoint stays fast. Saturated when health median > 500ms, drift > 100ms,
 * or cpuMs > 200ms. Returns {healthMs, driftMs, cpuMs, saturated}.
 */
export async function measureLoad(api) {
  const drifts = [];
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    await new Promise((r) => setTimeout(r, 25));
    drifts.push(performance.now() - t0 - 25);
  }
  drifts.sort((a, b) => a - b);
  const driftMs = Math.round(drifts[1]);
  let healthMs = null;
  if (api) {
    const rtts = [];
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      try { await api('/api/health'); rtts.push(performance.now() - t0); } catch { rtts.push(5000); }
    }
    rtts.sort((a, b) => a - b);
    healthMs = Math.round(rtts[1]);
  }
  // W3 refinement: CPU-contention probe. Health RTT alone misses a concurrent
  // CPU-heavy build -- a sub-ms endpoint stays fast while a 300ms synchronous
  // index stretches 15x under preemption (measured 4720ms in the W3 parallel
  // full suite, 461ms standalone). A fixed synchronous workload detects the
  // stolen CPU directly: 20k sha256 rounds measure ~41-48ms on the quiescent
  // baseline hardware (i7-13700F, docs/42 §1.5); >200ms (~4x) means contention.
  // An injected ASYNC index delay consumes no CPU, so the mutation negative
  // control stays enforced; a real synchronous index regression likewise.
  const w0 = performance.now();
  const wbuf = Buffer.alloc(1024, 7);
  for (let i = 0; i < 20000; i++) crypto.createHash('sha256').update(wbuf).digest();
  const cpuMs = Math.round(performance.now() - w0);
  return { healthMs, driftMs, cpuMs, saturated: driftMs > 100 || (healthMs !== null && healthMs > 500) || cpuMs > 200 };
}

/**
 * The performance verdict (design §1.4): the budget applies to the Bridge's
 * own index path -- the default STATIC discovery. Both cold and hot max must
 * be inside the budget and every answer must carry exactly 500 cases.
 */
export function evaluatePerf({ cold, hot, hotCounts, budgetMs = BUDGET_MS }) {
  const ok = cold.status === 200 && cold.count === 500 && cold.ms <= budgetMs
    && hot.max !== null && hot.max <= budgetMs
    && (hotCounts ?? []).every((c) => c === 500);
  return { ok, budgetMs };
}

export const TERMINAL = ['passed', 'failed', 'error', 'cancelled', 'interrupted'];

/**
 * The concurrency verdict (design §3): UID / sequence / status must not
 * overlap across the concurrent runs of one Bridge.
 *
 * `entries` is one record per concurrent run:
 *   { projectId, catalogUids, run, replay }
 * `guard` is the [status, body] of the refused second run of the SAME project.
 */
export function evaluateConcurrency({ entries, guard, maxConcurrentRunning }) {
  const checks = {};
  const details = [];
  const ids = entries.map((e) => e.run.id);
  checks.uidUnique = new Set(ids).size === ids.length;
  if (!checks.uidUnique) details.push(`run ids collide: ${JSON.stringify(ids)}`);

  let selectionInside = true, selectionDisjoint = true, attemptsInside = true;
  for (const e of entries) {
    const sel = e.run.selectionUids ?? [];
    const own = new Set(e.catalogUids);
    if (!sel.every((u) => own.has(u))) { selectionInside = false; details.push(`run ${e.run.id} selects uids outside its own catalogue`); }
    for (const a of e.run.attempts ?? []) {
      if (a.testUid && !sel.includes(a.testUid)) { attemptsInside = false; details.push(`run ${e.run.id} has an attempt outside its selection: ${a.testUid}`); }
    }
  }
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const a = new Set(entries[i].run.selectionUids ?? []);
      if ((entries[j].run.selectionUids ?? []).some((u) => a.has(u))) { selectionDisjoint = false; details.push(`runs ${entries[i].run.id} and ${entries[j].run.id} share selected uids`); }
    }
  }
  checks.selectionInsideCatalogue = selectionInside;
  checks.selectionDisjoint = selectionDisjoint;
  checks.attemptsInsideSelection = attemptsInside;

  let firstSeq = true, streamsIntact = true, pairUnique = true, stateMatchesLog = true;
  const pairs = new Set();
  for (const e of entries) {
    if (e.run.seq !== 1) { firstSeq = false; details.push(`run ${e.run.id} of a fresh project has seq=${e.run.seq}, expected 1`); }
    const r = e.replay;
    if ((r.gaps ?? []).length || (r.duplicates ?? []).length || (r.unsequenced ?? []).length) {
      streamsIntact = false;
      details.push(`run ${e.run.id} event stream damaged: gaps=${JSON.stringify(r.gaps)} duplicates=${JSON.stringify(r.duplicates)} unsequenced=${JSON.stringify(r.unsequenced)}`);
    }
    for (const ev of r.events ?? []) {
      const key = `${e.run.id}:${ev.seq}`;
      if (pairs.has(key)) { pairUnique = false; details.push(`duplicate (runId,seq) pair ${key}`); }
      pairs.add(key);
    }
    const stateSeqs = (e.run.events ?? []).map((x) => x.seq).join(',');
    const logSeqs = (r.events ?? []).map((x) => x.seq).join(',');
    if (stateSeqs !== logSeqs) { stateMatchesLog = false; details.push(`run ${e.run.id} state events [${stateSeqs}] differ from the durable log [${logSeqs}]`); }
  }
  checks.firstRunSeqPerProject = firstSeq;
  checks.eventStreamsIntact = streamsIntact;
  checks.runSeqPairUnique = pairUnique;
  checks.stateMatchesLog = stateMatchesLog;

  let allPassed = true, replayAgrees = true;
  for (const e of entries) {
    if (e.run.status !== 'passed') { allPassed = false; details.push(`run ${e.run.id} ended '${e.run.status}' (error=${e.run.error ?? '-'})`); }
    if (!(e.replay.agrees === true && e.replay.valid === true)) { replayAgrees = false; details.push(`run ${e.run.id} replay disagrees: agrees=${e.replay.agrees} valid=${e.replay.valid}`); }
  }
  checks.allRunsPassed = allPassed;
  checks.replayAgreesWithRecord = replayAgrees;
  checks.sameProjectGuard = guard?.[0] === 409 && guard?.[1]?.error === 'PROJECT_ALREADY_RUNNING';
  if (!checks.sameProjectGuard) details.push(`the second run of a busy project was not refused 409 PROJECT_ALREADY_RUNNING: ${JSON.stringify(guard)}`);
  // The concurrency must be OBSERVED, not assumed: at least two runs were
  // 'running' at the same polling tick.
  checks.concurrentOverlapObserved = (maxConcurrentRunning ?? 0) >= 2;
  if (!checks.concurrentOverlapObserved) details.push(`no overlapping 'running' states observed (max=${maxConcurrentRunning ?? 0})`);

  const ok = Object.values(checks).every(Boolean);
  return { ok, checks, details };
}