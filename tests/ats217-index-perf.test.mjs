/**
 * ATS-217: the 500-case index performance over the REAL Bridge.
 *
 * Design: docs/42-ATS217-INDEX-PERF.md (§1). The budget (3000 ms) applies to
 * the Bridge's own index path -- the default STATIC discovery of an untrusted
 * project. Cold = the first request of a freshly spawned Bridge; hot = 10
 * consecutive repeats. The authoritative path (the project's own CLI
 * subprocess) is measured by the ST probe as INFORMATIONAL, not here.
 *
 * This file needs NO Playwright installation: the static index reads source
 * files only. The port comes from freePort() via ATS_PORT; the data directory
 * is isolated via ATS_DATA_DIR.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  BUDGET_MS, hardwareBaseline, write500Fixture, startBridge, stats, timedGet, evaluatePerf, measureLoad,
} from '../tools/ats217-probes/lib-ats217.mjs';

const root = path.resolve(import.meta.dirname, '..');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'ats217-perf-'));
const fixture = path.join(data, 'p500');
let bridge, projectId, cold, hotRuns;

test('ST-ATS217-PERF-SETUP: fixture of 500 cases and a real bridge', async () => {
  write500Fixture(fixture, null);
  bridge = await startBridge({ repoRoot: root, serverRoot: path.join(root, 'server'), dataDir: path.join(data, 'state') });
  const [status, body] = await bridge.api('/api/projects', 'POST', { path: fixture });
  assert.equal(status, 201);
  projectId = body.project.id;
  console.log(`hardware: ${JSON.stringify(hardwareBaseline())}`);
});

test('ST-ATS217-PERF-COLD: the first index answer carries 500 cases within the budget', async (t) => {
  cold = await timedGet(bridge.api, `/api/projects/${projectId}/tests`);
  console.log(`static cold: ${cold.ms}ms (cases=${cold.count}, discovery=${cold.discovery})`);
  assert.equal(cold.status, 200);
  assert.equal(cold.count, 500);
  assert.equal(cold.discovery, 'static');
  // Design §1.5: the budget is a wall-clock claim about the Bridge's index
  // path, measured on a quiescent machine. Under the saturated parallel full
  // suite the number is recorded but the budget verdict belongs to the
  // standalone ST bench (tools/ats217-probes/st-ats217.mjs).
  const load = await measureLoad(bridge.api);
  if (load.saturated) {
    console.log(`load-saturated (health ${load.healthMs}ms, timer drift ${load.driftMs}ms, cpu ${load.cpuMs}ms): cold budget deferred to the ST bench; measured ${cold.ms}ms`);
    t.skip(`machine saturated (health ${load.healthMs}ms); budget enforced by the standalone ST bench`);
    return;
  }
  assert.ok(cold.ms <= BUDGET_MS, `cold index took ${cold.ms}ms, budget ${BUDGET_MS}ms`);
});

test('ST-ATS217-PERF-HOT: 10 repeats stay inside the budget (p50/p95/max recorded)', async (t) => {
  const loadBefore = await measureLoad(bridge.api);
  hotRuns = [];
  for (let i = 0; i < 10; i++) hotRuns.push(await timedGet(bridge.api, `/api/projects/${projectId}/tests`));
  const hot = stats(hotRuns.map((r) => r.ms));
  console.log(`static hot: n=${hot.n} p50=${hot.p50}ms p95=${hot.p95}ms max=${hot.max}ms samples=${JSON.stringify(hot.samples)}`);
  for (const r of hotRuns) {
    assert.equal(r.status, 200);
    assert.equal(r.count, 500);
  }
  const loadAfter = await measureLoad(bridge.api);
  const load = loadBefore.saturated ? loadBefore : loadAfter;
  if (load.saturated) {
    console.log(`load-saturated (health ${load.healthMs}ms, timer drift ${load.driftMs}ms, cpu ${load.cpuMs}ms): hot budget deferred to the ST bench; measured max ${hot.max}ms`);
    t.skip(`machine saturated (health ${load.healthMs}ms); budget enforced by the standalone ST bench`);
    return;
  }
  assert.ok(hot.max <= BUDGET_MS, `hot index max ${hot.max}ms, budget ${BUDGET_MS}ms`);
  const verdict = evaluatePerf({ cold, hot, hotCounts: hotRuns.map((r) => r.count) });
  assert.equal(verdict.ok, true);
});

test('ST-ATS217-PERF-UIDS: the 500 cases carry 500 distinct uids', async () => {
  const [, body] = await bridge.api(`/api/projects/${projectId}/tests`);
  const uids = body.tests.map((t) => t.uid);
  assert.equal(new Set(uids).size, 500);
});

test.after(async () => {
  if (bridge) await bridge.kill();
  try { fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* best effort */ }
});