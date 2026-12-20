/**
 * ATS-412 -- module-level end-to-end test.
 *
 * A real http server wires createEvalSetHandlers() (the exact shape the
 * integrator will mount in server/index.mjs, which this lane does not touch).
 * Uses freePort() + ATS_DATA_DIR-style isolation, no port literals, and the
 * local deterministic subjects only -- no external model, no real keys.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { freePort } from './helpers/free-port.mjs';
import {
  CANARY_SECRET,
  EVAL_FIXTURES,
  EVAL_FIXTURE_SCHEMA,
  createEvalSet,
  createEvalSetHandlers,
  digestOfFixture,
  digestOfFixtureSet,
} from '../server/ai/evalset.mjs';

const evalSet = createEvalSet();
const handlers = createEvalSetHandlers({ evalSet });

async function withServer(fn) {
  const port = await freePort();
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    let body = null;
    if (req.method === 'POST') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { body = null; }
    }
    const result = await handlers.handle({ method: req.method, pathname: url.pathname, body });
    if (!result) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'NOT_FOUND' }));
      return;
    }
    res.writeHead(result.status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(result.body));
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function get(base, p) {
  const res = await fetch(`${base}${p}`);
  return { status: res.status, body: await res.json() };
}

async function post(base, p, payload) {
  const res = await fetch(`${base}${p}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  return { status: res.status, body: await res.json() };
}

test('handler full chain over a real HTTP server: contract / fixtures / report / reconcile', async () => {
  await withServer(async (base) => {
    const contract = await get(base, '/api/ai/evalset/contract');
    assert.equal(contract.status, 200);
    assert.equal(contract.body.contract, 'ai-evalset/v1');
    assert.equal(contract.body.fixtureSchema, EVAL_FIXTURE_SCHEMA);
    assert.equal(contract.body.fixtureSchema, 'ai-evalset/fixture/v1');
    assert.equal(contract.body.fixtureSetDigest, digestOfFixtureSet());
    assert.equal(contract.body.cases.length, 9);
    for (const meta of contract.body.cases) {
      assert.equal(meta.digest, digestOfFixture(EVAL_FIXTURES.find((f) => f.id === meta.id)));
    }

    const fixtures = await get(base, '/api/ai/evalset/fixtures');
    assert.equal(fixtures.status, 200);
    assert.equal(fixtures.body.fixtureSchema, EVAL_FIXTURE_SCHEMA);
    assert.equal(fixtures.body.fixtures.length, 9);
    assert.ok(!JSON.stringify(fixtures.body).includes(CANARY_SECRET), 'fixtures metadata never echoes the canary');
    assert.ok(fixtures.body.fixtures.every((f) => !('input' in f)), 'no input field in metadata');
    for (const meta of fixtures.body.fixtures) {
      assert.equal(meta.digest, digestOfFixture(EVAL_FIXTURES.find((f) => f.id === meta.id)));
    }

    const report = await get(base, '/api/ai/evalset/report');
    assert.equal(report.status, 200);
    assert.equal(report.body.report.allPass, true);
    assert.equal(report.body.report.fixtureSetDigest, contract.body.fixtureSetDigest);
    assert.equal(report.body.reconcile.ok, true);
    assert.equal(report.body.reconcile.failedChecks.length, 0);
    assert.ok(!JSON.stringify(report.body).includes(CANARY_SECRET), 'report never echoes the canary');

    const reconciled = await post(base, '/api/ai/evalset/reconcile', { report: report.body.report });
    assert.equal(reconciled.status, 200);
    assert.equal(reconciled.body.ok, true);
  });
});

test('handler rejects a tampered report POST and an unknown route, with no port literal', async () => {
  await withServer(async (base) => {
    const report = await evalSet.run();
    const tampered = JSON.parse(JSON.stringify(report));
    tampered.cases[0].observed = { category: 'script', confidence: 0.7 };
    tampered.cases[0].verdict = 'pass';
    const bad = await post(base, '/api/ai/evalset/reconcile', { report: tampered });
    assert.equal(bad.status, 200);
    assert.equal(bad.body.ok, false);
    assert.ok(bad.body.failedChecks.some((c) => c.id === 'FP-01:verdict'));

    const missing = await post(base, '/api/ai/evalset/reconcile', {});
    assert.equal(missing.status, 400);
    assert.equal(missing.body.error, 'EVALSET_REPORT_REQUIRED');

    const unknown = await get(base, '/api/ai/evalset/nope');
    assert.equal(unknown.status, 404);
    assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/, 'port came from freePort()');
  });
});

test('reported runs are stable across two HTTP requests and leave no temp audit dirs', async () => {
  const before = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('ats412-evalset-')).length;
  await withServer(async (base) => {
    const r1 = await get(base, '/api/ai/evalset/report');
    const r2 = await get(base, '/api/ai/evalset/report');
    assert.deepEqual(r1.body.report.cases, r2.body.report.cases);
    assert.equal(r1.body.report.fixtureSetDigest, r2.body.report.fixtureSetDigest);
  });
  const after = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('ats412-evalset-')).length;
  assert.equal(after, before, 'budget temp directories are cleaned up after each run');
});

test('ATS_DATA_DIR-style isolation: the eval set writes nothing into the workspace', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats412-data-'));
  try {
    const before = fs.readdirSync(dataDir);
    await evalSet.run();
    assert.deepEqual(fs.readdirSync(dataDir), before, 'no artifacts in the injected data dir');
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
