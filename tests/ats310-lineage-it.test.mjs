/**
 * ATS-310 -- the lineage data chain: integration test on a REAL Bridge.
 *
 * The component itself cannot be rendered here (no node_modules, no
 * browser -- recorded in docs/evidence/ATS-310/README.md). What CAN be
 * measured end to end is the DATA chain the component depends on:
 *
 *   real Bridge process (server/index.mjs, ATS_DATA_DIR isolated,
 *   ATS_PORT from freePort()) -> GET /api/traceability (the additive
 *   checks.requirementIndex) -> per-requirement ?requirement=KEY walks
 *   -> buildLineage() -> isolation / selection / filters.
 *
 * This proves the transform consumes the REAL endpoint payloads, not a
 * shape invented in a fixture.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

import { freePort } from './helpers/free-port.mjs';
import {
  buildLineage, isolatedNodes, applyFilters, selectionDetail, toFlowElements,
} from '../apps/studio/app/components/lineage-graph.mjs';

const root = path.resolve(import.meta.dirname, '..');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'ats310-it-'));
const port = await freePort();
let cp, token;
let summary, traces, lineage;

async function ready() {
  for (let i = 0; i < 400; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw Error('server did not boot');
}

async function api(endpoint, auth = true) {
  const r = await fetch(`http://127.0.0.1:${port}${endpoint}`, {
    headers: auth ? { 'X-ATS-Token': token } : {},
  });
  return [r.status, await r.json()];
}

test('IT-ATS310-001: start the real bridge (isolated data dir, free port)', async () => {
  cp = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: data },
    stdio: 'ignore',
  });
  await ready();
  const r = await api('/api/session', false);
  token = r[1].token;
  assert.ok(token);
});

test('IT-ATS310-002: the summary carries the requirementIndex -- one entry per chain, keys match', async () => {
  const [status, body] = await api('/api/traceability');
  assert.equal(status, 200);
  summary = body;
  const index = body.checks.requirementIndex;
  assert.ok(Array.isArray(index), 'the additive enumeration is served by the EXISTING route');
  assert.equal(index.length, body.chains, 'one entry per chain -- the count and the list agree');
  for (const entry of index) {
    assert.ok(entry.key && entry.uid && entry.coverage, 'each entry names the key, uid and coverage');
  }
});

test('IT-ATS310-003: walk every requirement down and project -- the graph is non-empty and complete', async () => {
  const index = summary.checks.requirementIndex;
  traces = [];
  for (const { key } of index) {
    const [status, body] = await api(`/api/traceability?requirement=${encodeURIComponent(key)}`);
    assert.equal(status, 200);
    assert.equal(body.found, true, `the enumerated requirement ${key} must walk`);
    traces.push(body);
  }
  lineage = buildLineage(traces);
  assert.ok(lineage.nodes.length > 0 && lineage.edges.length > 0);
  const reqNodes = lineage.nodes.filter((n) => n.kind === 'requirement');
  assert.equal(reqNodes.length, index.length, 'every enumerated requirement is a node');
  assert.deepEqual(reqNodes.map((n) => n.key).sort(), index.map((e) => e.key).sort());
});

test('IT-ATS310-004: the isolated requirements are EXACTLY the chains with no test case', async () => {
  const isolated = isolatedNodes(lineage).filter((n) => n.kind === 'requirement');
  const noCase = traces.filter((t) => (t.cases ?? []).length === 0).map((t) => t.requirement);
  assert.deepEqual(isolated.map((n) => n.key).sort(), noCase.sort(),
    'isolation agrees with the chains the server says have no case');
  assert.ok(isolated.length > 0, 'the real repository HAS uncovered requirements -- the banner has something to say');
});

test('IT-ATS310-005: the selection detail of a verified requirement names real evidence files', async () => {
  const withEvidence = traces.find((t) => (t.cases ?? []).some((c) => (c.evidence ?? []).length > 0));
  assert.ok(withEvidence, 'the real repository has evidence-backed chains');
  const detail = selectionDetail(lineage, withEvidence.requirement);
  assert.equal(detail.found, true);
  assert.ok(detail.evidenceCount > 0);
  const files = detail.cases.flatMap((c) => c.evidence.map((e) => e.file));
  assert.ok(files.every((f) => typeof f === 'string' && f.length > 0));
  // The detail agrees with the trace it came from -- no invented evidence.
  const traceCount = withEvidence.cases.reduce((n, c) => n + (c.evidence ?? []).length, 0);
  assert.equal(detail.evidenceCount, traceCount);
});

test('IT-ATS310-006: filters over the REAL graph never leave a dangling edge', async () => {
  for (const view of [{ kinds: ['requirement'] }, { kinds: ['testcase', 'evidence'] }, { status: 'PASS' }, { status: 'verified' }]) {
    const { nodes, edges } = toFlowElements(lineage, view);
    const ids = new Set(nodes.map((n) => n.id));
    for (const e of edges) assert.ok(ids.has(e.source) && ids.has(e.target));
  }
  const reqOnly = applyFilters(lineage, { kinds: ['requirement'] });
  assert.equal(reqOnly.edges.length, 0);
  assert.equal(reqOnly.nodes.length, summary.checks.requirementIndex.length);
});

test('IT-ATS310-007: the projection is deterministic over the real payloads', async () => {
  const a = toFlowElements(lineage, {});
  const b = toFlowElements(buildLineage(traces), {});
  assert.deepEqual(a, b, 'the same endpoint answers produce the same picture');
});

test('IT-ATS310-008: the bridge shuts down and the isolated data dir is removed', async () => {
  cp.kill();
  await new Promise((resolve) => cp.on('exit', resolve));
  fs.rmSync(data, { recursive: true, force: true });
});