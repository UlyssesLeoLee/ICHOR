/**
 * ATS-414 integration tests: the budget gate over real files and real HTTP.
 *
 * The chain under test is the full module-level one:
 *
 *   executeWithBudget -> createAiProvider -> createTransport (mock fetch)
 *                     -> JSONL audit on disk -> createBudgetHandlers
 *                     -> a real http server on a freePort() port
 *
 * This lane does not touch server/index.mjs; the IT wires the EXPORTED
 * handlers into its own http server, which is exactly what the integrator
 * will do on the Bridge. No port literal appears anywhere.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { freePort } from './helpers/free-port.mjs';

import { createBudgetLedger, createBudgetHandlers } from '../server/ai/budget.mjs';
import { createAiProvider } from '../server/ai/provider.mjs';
import { createTransport } from '../server/ai/transport.mjs';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'ats414-it-'));
const auditFile = path.join(data, 'budget', 'audit.jsonl');
const port = await freePort();

const PRICES = { 'model-provider/gpt-fake': { promptPer1k: 2, completionPer1k: 6 } };

let fetchCalls = 0;
function fakeFetch(answer = 'the model answer') {
  return async () => {
    fetchCalls += 1;
    return {
      status: 200,
      text: async () => JSON.stringify({
        choices: [{ message: { content: answer }, finish_reason: 'stop' }],
      }),
    };
  };
}

function modelProvider(fetchImpl = fakeFetch()) {
  return createAiProvider({
    id: 'model-provider',
    protocol: 'openai-chat',
    config: { model: 'gpt-fake', maxTokens: 1024 },
    transport: createTransport({ fetch: fetchImpl }),
  });
}

const REQUEST = {
  role: 'planner',
  instructions: 'plan something',
  inputs: [{ kind: 'requirement', ref: 'REQ-1', content: '用户登录后可以修改昵称。' }],
};

let ledger = createBudgetLedger({ auditFile, limits: { perRunTokens: 100_000, globalCostUsd: 100 }, prices: PRICES });
let handlers = createBudgetHandlers({ ledger });

const server = http.createServer(async (req, res) => {
  const { status, body } = await handlers.handle({ method: req.method, pathname: new URL(req.url, 'http://127.0.0.1').pathname });
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
});
await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));

async function api(pathname) {
  const r = await fetch(`http://127.0.0.1:${port}${pathname}`);
  return [r.status, await r.json()];
}

test('IT-BG-001: the full chain accounts the call and the HTTP query answers per AgentRun', async () => {
  const result = await ledger.executeWithBudget({
    agentRunId: 'agent-run-A', provider: modelProvider(), request: REQUEST,
  });
  assert.equal(result.provider, 'model-provider');
  assert.equal(fetchCalls, 1);
  // The audit really is on disk.
  const lines = fs.readFileSync(auditFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].agentRunId, 'agent-run-A');
  assert.equal(lines[0].model, 'gpt-fake');
  assert.equal(lines[0].priced, true);
  // The HTTP query answers with the same figures.
  const [status, body] = await api('/api/ai/budget/runs/agent-run-A');
  assert.equal(status, 200);
  assert.equal(body.totals.calls, 1);
  assert.equal(body.totals.totalTokens, lines[0].totalTokens);
  assert.equal(body.totals.costUsd, lines[0].costUsd);
  assert.equal(body.byModel[0].provider, 'model-provider');
  assert.equal(body.byModel[0].model, 'gpt-fake');
});

test('IT-BG-002: reaching the limit halts execution -- the provider is never reached again', async () => {
  const strictFile = path.join(data, 'strict.jsonl');
  const strict = createBudgetLedger({ auditFile: strictFile, limits: { perRunTokens: 1 }, prices: PRICES });
  await strict.executeWithBudget({ agentRunId: 'run-X', provider: modelProvider(), request: REQUEST });
  const before = fetchCalls;
  await assert.rejects(() => strict.executeWithBudget({ agentRunId: 'run-X', provider: modelProvider(), request: REQUEST }),
    (e) => e.code === 'AI_BUDGET_EXCEEDED');
  assert.equal(fetchCalls, before, 'no request may leave after the limit is reached');
  const query = strict.queryRun('run-X');
  assert.equal(query.exceeded, true);
  assert.ok(query.events.some((e) => e.event === 'budget.exceeded' && e.agentRunId === 'run-X'));
});

test('IT-BG-003: the account survives a restart (replay) and the HTTP surface follows', async () => {
  const before = (await api('/api/ai/budget/runs/agent-run-A'))[1];
  // A NEW ledger and NEW handlers over the same file, wired into the same server.
  ledger = createBudgetLedger({ auditFile, limits: { perRunTokens: 100_000, globalCostUsd: 100 }, prices: PRICES });
  handlers = createBudgetHandlers({ ledger });
  const [status, after] = await api('/api/ai/budget/runs/agent-run-A');
  assert.equal(status, 200);
  assert.deepEqual(after.totals, before.totals);
});

test('IT-BG-004: aborting mid-flight halts the wait over the real transport path', async () => {
  const controller = new AbortController();
  const slowFetch = () => new Promise((resolve) => { setTimeout(() => resolve({ status: 200, text: async () => '{}' }), 300); });
  const provider = createAiProvider({
    id: 'slow-provider', protocol: 'openai-chat', config: { model: 'slow' },
    transport: createTransport({ fetch: slowFetch, timeoutMs: 10_000 }),
  });
  const pending = ledger.executeWithBudget({
    agentRunId: 'run-abort', provider, request: REQUEST, signal: controller.signal,
  });
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(() => pending, (e) => e.code === 'AI_RUN_ABORTED');
  const query = ledger.queryRun('run-abort');
  assert.equal(query.totals.calls, 0, 'no success usage may be recorded for an aborted call');
  assert.ok(query.events.some((e) => e.event === 'run.aborted' && e.phase === 'during'));
});

test('IT-BG-005: a resolved secret never appears in the audit log', async () => {
  const SECRET = 'sk-it-secret-never-logged';
  const secretFile = path.join(data, 'secret.jsonl');
  const secretLedger = createBudgetLedger({ auditFile: secretFile, prices: PRICES });
  const provider = createAiProvider({
    id: 'cred-provider', protocol: 'openai-chat',
    config: { model: 'gpt-fake', credentialId: `cred_${'a'.repeat(24)}` },
    resolveKey: async () => SECRET,
    transport: createTransport({ fetch: fakeFetch() }),
  });
  await secretLedger.executeWithBudget({
    agentRunId: 'run-secret', provider, request: REQUEST,
    usage: { promptTokens: 5, completionTokens: 5, apiKey: SECRET, note: SECRET },
  });
  const onDisk = fs.readFileSync(secretFile, 'utf8');
  assert.ok(!onDisk.includes(SECRET), 'the audit log must not carry the secret');
  assert.ok(!onDisk.includes('apiKey'));
});

test('IT-BG-006: the runs listing and the contract are queryable over HTTP', async () => {
  await ledger.executeWithBudget({ agentRunId: 'agent-run-B', provider: modelProvider(), request: REQUEST });
  const [status, body] = await api('/api/ai/budget/runs');
  assert.equal(status, 200);
  const ids = body.runs.map((r) => r.agentRunId);
  assert.ok(ids.includes('agent-run-A') && ids.includes('agent-run-B'));
  const [cs, contract] = await api('/api/ai/budget/contract');
  assert.equal(cs, 200);
  assert.equal(contract.statusByCode.AI_BUDGET_EXCEEDED, 429);
  assert.equal(contract.statusByCode.AI_RUN_ABORTED, 499);
});

test('IT-BG-007: unknown routes 404 and wrong methods 405 over HTTP', async () => {
  assert.equal((await api('/api/ai/budget/unknown'))[0], 404);
  const r = await fetch(`http://127.0.0.1:${port}/api/ai/budget/runs`, { method: 'POST' });
  assert.equal(r.status, 405);
});

test('IT-BG-008: teardown', async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(data, { recursive: true, force: true });
});