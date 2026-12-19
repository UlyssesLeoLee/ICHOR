/**
 * ATS-414 unit tests: the budget gate and the per-AgentRun account.
 *
 *   UT-BG-0xx  the account   -- validation, whitelist, cost estimation;
 *   UT-BG-1xx  the gate      -- per-run/global limits halt execution,
 *                               the refusal is audited, runs are isolated;
 *   UT-BG-2xx  the execution -- provider abstraction, abort before/during,
 *                               usage precedence;
 *   UT-BG-3xx  the query     -- per-run isolation, replay after restart,
 *                               handlers and the published contract.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  BUDGET_CONTRACT_VERSION, BUDGET_ERROR_CODES,
  estimateTokens, createBudgetLedger, createBudgetHandlers, describeBudgetContract,
} from '../server/ai/budget.mjs';
import { AI_ERROR_CODES, AI_STATUS_FOR_CODE, isRetryableAiError } from '../server/ai/errors.mjs';
import { explainAiError } from '../server/ai/fallback.mjs';

let counter = 0;
function tmpAudit() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats414-ut-'));
  counter += 1;
  return path.join(dir, `audit-${counter}.jsonl`);
}

const fixedNow = () => 1_700_000_000_000;

function usage(overrides = {}) {
  return {
    agentRunId: 'run-1', provider: 'p1', model: 'm1',
    promptTokens: 100, completionTokens: 50, ...overrides,
  };
}

function okProvider(id = 'p1', text = 'answer') {
  return { id, config: { model: 'm1' }, async complete() { return { text }; } };
}

/* ---------------- the account ---------------- */

test('UT-BG-001: a ledger without an audit file is refused (no unrecorded accounting)', () => {
  assert.throws(() => createBudgetLedger({}), (e) => e.code === 'AI_PROVIDER_CONFIG_INVALID');
  assert.throws(() => createBudgetLedger({ auditFile: '  ' }), (e) => e.code === 'AI_PROVIDER_CONFIG_INVALID');
});

test('UT-BG-002: limits must be known keys with positive numbers', () => {
  assert.throws(() => createBudgetLedger({ auditFile: tmpAudit(), limits: { perRunWhatever: 5 } }),
    (e) => e.code === 'AI_PROVIDER_CONFIG_INVALID');
  assert.throws(() => createBudgetLedger({ auditFile: tmpAudit(), limits: { perRunTokens: 0 } }),
    (e) => e.code === 'AI_PROVIDER_CONFIG_INVALID');
  assert.throws(() => createBudgetLedger({ auditFile: tmpAudit(), limits: { globalCostUsd: -1 } }),
    (e) => e.code === 'AI_PROVIDER_CONFIG_INVALID');
});

test('UT-BG-003: a price entry needs both per-1K rates', () => {
  assert.throws(() => createBudgetLedger({ auditFile: tmpAudit(), prices: { 'p1/m1': { promptPer1k: 1 } } }),
    (e) => e.code === 'AI_PROVIDER_CONFIG_INVALID');
});

test('UT-BG-004: usage without an AgentRun dimension is refused (no anonymous account)', () => {
  const ledger = createBudgetLedger({ auditFile: tmpAudit(), now: fixedNow });
  assert.throws(() => ledger.recordUsage({ provider: 'p', promptTokens: 1, completionTokens: 1 }),
    (e) => e.code === 'AI_PROVIDER_REQUEST_INVALID');
  assert.throws(() => ledger.recordUsage(usage({ agentRunId: '   ' })),
    (e) => e.code === 'AI_PROVIDER_REQUEST_INVALID');
  assert.throws(() => ledger.queryRun(''), (e) => e.code === 'AI_PROVIDER_REQUEST_INVALID');
});

test('UT-BG-005: usage needs a provider and non-negative integer token counts', () => {
  const ledger = createBudgetLedger({ auditFile: tmpAudit(), now: fixedNow });
  assert.throws(() => ledger.recordUsage(usage({ provider: '' })), (e) => e.code === 'AI_PROVIDER_REQUEST_INVALID');
  assert.throws(() => ledger.recordUsage(usage({ promptTokens: -1 })), (e) => e.code === 'AI_PROVIDER_REQUEST_INVALID');
  assert.throws(() => ledger.recordUsage(usage({ completionTokens: 1.5 })), (e) => e.code === 'AI_PROVIDER_REQUEST_INVALID');
  assert.throws(() => ledger.recordUsage(usage({ costUsd: -0.5 })), (e) => e.code === 'AI_PROVIDER_REQUEST_INVALID');
});

test('UT-BG-006: the entry is built from a whitelist -- caller extras never enter the log', () => {
  const auditFile = tmpAudit();
  const ledger = createBudgetLedger({ auditFile, now: fixedNow });
  const entry = ledger.recordUsage(usage({
    apiKey: 'sk-super-secret-value', headers: { authorization: 'Bearer sk-super-secret-value' },
    whatever: { nested: 'sk-super-secret-value' },
  }));
  assert.equal(entry.apiKey, undefined);
  assert.equal(entry.headers, undefined);
  assert.equal(entry.whatever, undefined);
  const onDisk = fs.readFileSync(auditFile, 'utf8');
  assert.ok(!onDisk.includes('sk-super-secret-value'), 'the secret must not be on disk');
  assert.deepEqual(Object.keys(entry).sort(), [
    'agentRunId', 'completionTokens', 'costUsd', 'event', 'model', 'priced',
    'promptTokens', 'provider', 'seq', 'timestamp', 'totalTokens',
  ].sort());
});

test('UT-BG-007: cost is estimated from the price table (provider/model, then model, then provider)', () => {
  const ledger = createBudgetLedger({
    auditFile: tmpAudit(),
    prices: {
      'p1/m1': { promptPer1k: 2, completionPer1k: 6 },
      m2: { promptPer1k: 1, completionPer1k: 1 },
      p3: { promptPer1k: 10, completionPer1k: 10 },
    },
    now: fixedNow,
  });
  assert.equal(ledger.recordUsage(usage()).costUsd, 0.5); // 100/1000*2 + 50/1000*6
  assert.equal(ledger.recordUsage(usage({ model: 'm2' })).costUsd, 0.15);
  assert.equal(ledger.recordUsage(usage({ provider: 'p3', model: 'unknown' })).costUsd, 1.5);
});

test('UT-BG-008: without a price entry the cost is 0 and priced:false (no pretend billing)', () => {
  const ledger = createBudgetLedger({ auditFile: tmpAudit(), now: fixedNow });
  const entry = ledger.recordUsage(usage());
  assert.equal(entry.costUsd, 0);
  assert.equal(entry.priced, false);
});

test('UT-BG-009: an explicit cost wins over the estimate', () => {
  const ledger = createBudgetLedger({
    auditFile: tmpAudit(), prices: { 'p1/m1': { promptPer1k: 2, completionPer1k: 6 } }, now: fixedNow,
  });
  const entry = ledger.recordUsage(usage({ costUsd: 0.1234567 }));
  assert.equal(entry.costUsd, 0.123457);
  assert.equal(entry.priced, true);
});

test('UT-BG-010: the token estimate is deterministic ceil(chars/4)', () => {
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens('abcd'), 1);
  assert.equal(estimateTokens('abcde'), 2);
  assert.equal(estimateTokens(null), 0);
});

/* ---------------- the gate ---------------- */

test('UT-BG-100: reaching the per-run token limit halts the next call and is audited', () => {
  const auditFile = tmpAudit();
  const ledger = createBudgetLedger({ auditFile, limits: { perRunTokens: 150 }, now: fixedNow });
  ledger.recordUsage(usage()); // 150 tokens
  assert.throws(() => ledger.checkBudget('run-1'), (e) => {
    assert.equal(e.code, 'AI_BUDGET_EXCEEDED');
    assert.equal(e.details.scope, 'agent-run');
    assert.equal(e.details.dimension, 'tokens');
    assert.equal(e.details.limit, 150);
    assert.equal(e.details.used, 150);
    return true;
  });
  const events = ledger.queryRun('run-1').events.filter((e) => e.event === 'budget.exceeded');
  assert.equal(events.length, 1);
  assert.equal(events[0].agentRunId, 'run-1');
  assert.ok(fs.readFileSync(auditFile, 'utf8').includes('budget.exceeded'));
});

test('UT-BG-101: one run spending its budget does not halt another run', () => {
  const ledger = createBudgetLedger({ auditFile: tmpAudit(), limits: { perRunTokens: 150 }, now: fixedNow });
  ledger.recordUsage(usage());
  assert.throws(() => ledger.checkBudget('run-1'), (e) => e.code === 'AI_BUDGET_EXCEEDED');
  assert.equal(ledger.checkBudget('run-2').ok, true);
});

test('UT-BG-102: the global token limit adds up across runs', () => {
  const ledger = createBudgetLedger({ auditFile: tmpAudit(), limits: { globalTokens: 200 }, now: fixedNow });
  ledger.recordUsage(usage({ agentRunId: 'run-1' })); // 150
  ledger.recordUsage(usage({ agentRunId: 'run-2', promptTokens: 40, completionTokens: 10 })); // +50
  assert.throws(() => ledger.checkBudget('run-3'), (e) => {
    assert.equal(e.details.scope, 'global');
    return e.code === 'AI_BUDGET_EXCEEDED';
  });
});

test('UT-BG-103: the per-run cost limit halts execution', () => {
  const ledger = createBudgetLedger({
    auditFile: tmpAudit(), limits: { perRunCostUsd: 0.5 },
    prices: { 'p1/m1': { promptPer1k: 2, completionPer1k: 6 } }, now: fixedNow,
  });
  ledger.recordUsage(usage()); // 0.5 USD
  assert.throws(() => ledger.checkBudget('run-1'), (e) => {
    assert.equal(e.details.dimension, 'costUsd');
    return e.code === 'AI_BUDGET_EXCEEDED';
  });
});

test('UT-BG-104: the global cost limit halts execution', () => {
  const ledger = createBudgetLedger({ auditFile: tmpAudit(), limits: { globalCostUsd: 0.4 }, now: fixedNow });
  ledger.recordUsage(usage({ costUsd: 0.4 }));
  assert.throws(() => ledger.checkBudget('run-2'), (e) => {
    assert.equal(e.details.scope, 'global');
    assert.equal(e.details.dimension, 'costUsd');
    return e.code === 'AI_BUDGET_EXCEEDED';
  });
});

test('UT-BG-105: the budget codes join the existing classification (non-retryable, published statuses)', () => {
  for (const code of BUDGET_ERROR_CODES) {
    assert.ok(AI_ERROR_CODES.includes(code));
    assert.equal(isRetryableAiError({ code }), false, `${code} must not move the fallback chain`);
    assert.ok(explainAiError(code).length > 0);
  }
  assert.equal(AI_STATUS_FOR_CODE.AI_BUDGET_EXCEEDED, 429);
  assert.equal(AI_STATUS_FOR_CODE.AI_RUN_ABORTED, 499);
});

/* ---------------- the execution ---------------- */

test('UT-BG-200: executeWithBudget records estimated usage with provider/model/timestamp', async () => {
  const ledger = createBudgetLedger({ auditFile: tmpAudit(), now: fixedNow });
  const result = await ledger.executeWithBudget({
    agentRunId: 'run-1', provider: okProvider(), request: { instructions: 'do', inputs: [] },
  });
  assert.equal(result.text, 'answer');
  assert.equal(result.provider, 'p1');
  assert.equal(result.usage.agentRunId, 'run-1');
  assert.equal(result.usage.model, 'm1');
  assert.equal(result.usage.provider, 'p1');
  assert.equal(result.usage.timestamp, fixedNow());
  assert.equal(result.usage.completionTokens, estimateTokens('answer'));
  assert.ok(result.usage.promptTokens > 0);
});

test('UT-BG-201: over the limit the provider is NEVER called (measured with a spy)', async () => {
  const ledger = createBudgetLedger({ auditFile: tmpAudit(), limits: { perRunTokens: 10 }, now: fixedNow });
  ledger.recordUsage(usage({ promptTokens: 10, completionTokens: 0 }));
  let calls = 0;
  const spy = { id: 'spy', async complete() { calls += 1; return { text: 'x' }; } };
  await assert.rejects(() => ledger.executeWithBudget({ agentRunId: 'run-1', provider: spy, request: {} }),
    (e) => e.code === 'AI_BUDGET_EXCEEDED');
  assert.equal(calls, 0, 'the gate must run before the provider');
});

test('UT-BG-202: a pre-aborted signal refuses the call and audits run.aborted', async () => {
  const ledger = createBudgetLedger({ auditFile: tmpAudit(), now: fixedNow });
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  const spy = { id: 'spy', async complete() { calls += 1; return { text: 'x' }; } };
  await assert.rejects(() => ledger.executeWithBudget({
    agentRunId: 'run-1', provider: spy, request: {}, signal: controller.signal,
  }), (e) => e.code === 'AI_RUN_ABORTED');
  assert.equal(calls, 0);
  const events = ledger.queryRun('run-1').events;
  assert.equal(events[0].event, 'run.aborted');
  assert.equal(events[0].phase, 'before');
  assert.equal(ledger.queryRun('run-1').totals.calls, 0);
});

test('UT-BG-203: aborting mid-flight halts the wait and records no success usage', async () => {
  const ledger = createBudgetLedger({ auditFile: tmpAudit(), now: fixedNow });
  const controller = new AbortController();
  const hanging = { id: 'hangs', complete: () => new Promise(() => {}) };
  const pending = ledger.executeWithBudget({
    agentRunId: 'run-1', provider: hanging, request: {}, signal: controller.signal,
  });
  setTimeout(() => controller.abort(), 10);
  await assert.rejects(() => pending, (e) => e.code === 'AI_RUN_ABORTED');
  const query = ledger.queryRun('run-1');
  assert.equal(query.totals.calls, 0);
  assert.ok(query.events.some((e) => e.event === 'run.aborted' && e.phase === 'during'));
});

test('UT-BG-204: a provider failure keeps its own AI error code', async () => {
  const ledger = createBudgetLedger({ auditFile: tmpAudit(), now: fixedNow });
  const broken = { id: 'broken', async complete() { const e = new Error('x'); e.code = 'AI_PROVIDER_AUTH_FAILED'; throw e; } };
  await assert.rejects(() => ledger.executeWithBudget({ agentRunId: 'run-1', provider: broken, request: {} }),
    (e) => e.code === 'AI_PROVIDER_AUTH_FAILED');
  assert.equal(ledger.queryRun('run-1').totals.calls, 0);
});

test('UT-BG-205: provider-reported usage wins over the estimate', async () => {
  const ledger = createBudgetLedger({ auditFile: tmpAudit(), now: fixedNow });
  const result = await ledger.executeWithBudget({
    agentRunId: 'run-1', provider: okProvider(), request: {},
    usage: { promptTokens: 11, completionTokens: 7, costUsd: 0.02 },
  });
  assert.equal(result.usage.promptTokens, 11);
  assert.equal(result.usage.completionTokens, 7);
  assert.equal(result.usage.totalTokens, 18);
  assert.equal(result.usage.costUsd, 0.02);
});

test('UT-BG-206: the call that reaches the limit succeeds; the NEXT call is halted', async () => {
  const ledger = createBudgetLedger({ auditFile: tmpAudit(), limits: { perRunTokens: 18 }, now: fixedNow });
  await ledger.executeWithBudget({
    agentRunId: 'run-1', provider: okProvider(), request: {},
    usage: { promptTokens: 10, completionTokens: 8 },
  });
  await assert.rejects(() => ledger.executeWithBudget({ agentRunId: 'run-1', provider: okProvider(), request: {} }),
    (e) => e.code === 'AI_BUDGET_EXCEEDED');
});

/* ---------------- the query ---------------- */

test('UT-BG-300: queryRun returns calls, events, totals and byModel groups of ONE run', () => {
  const ledger = createBudgetLedger({
    auditFile: tmpAudit(),
    prices: { 'p1/m1': { promptPer1k: 2, completionPer1k: 6 } }, now: fixedNow,
  });
  ledger.recordUsage(usage());
  ledger.recordUsage(usage({ model: 'm2', promptTokens: 10, completionTokens: 10 }));
  ledger.recordUsage(usage({ agentRunId: 'run-2' }));
  const query = ledger.queryRun('run-1');
  assert.equal(query.agentRunId, 'run-1');
  assert.equal(query.totals.calls, 2);
  assert.equal(query.totals.totalTokens, 170);
  assert.equal(query.byModel.length, 2);
  const m1 = query.byModel.find((g) => g.model === 'm1');
  assert.equal(m1.costUsd, 0.5);
  assert.ok(query.calls.every((c) => c.agentRunId === 'run-1'));
});

test('UT-BG-301: an unknown run queries as zero, not as an error', () => {
  const ledger = createBudgetLedger({ auditFile: tmpAudit(), now: fixedNow });
  const query = ledger.queryRun('never-seen');
  assert.equal(query.totals.calls, 0);
  assert.equal(query.totals.costUsd, 0);
  assert.deepEqual(query.calls, []);
});

test('UT-BG-302: listRuns summarises every run', () => {
  const ledger = createBudgetLedger({ auditFile: tmpAudit(), now: fixedNow });
  ledger.recordUsage(usage({ agentRunId: 'a' }));
  ledger.recordUsage(usage({ agentRunId: 'b' }));
  ledger.recordUsage(usage({ agentRunId: 'b' }));
  const runs = ledger.listRuns();
  assert.equal(runs.length, 2);
  assert.equal(runs.find((r) => r.agentRunId === 'b').totals.calls, 2);
});

test('UT-BG-303: a new ledger replays the audit file (the account survives a restart)', () => {
  const auditFile = tmpAudit();
  const first = createBudgetLedger({ auditFile, now: fixedNow });
  first.recordUsage(usage());
  first.recordUsage(usage({ agentRunId: 'run-2' }));
  const second = createBudgetLedger({ auditFile, now: fixedNow });
  assert.deepEqual(second.queryRun('run-1').totals, first.queryRun('run-1').totals);
  const entry = second.recordUsage(usage());
  assert.equal(entry.seq, 3, 'the sequence continues after the replay');
});

test('UT-BG-304: a corrupt audit line is refused loudly', () => {
  const auditFile = tmpAudit();
  fs.writeFileSync(auditFile, '{"seq":1}\nnot json\n');
  assert.throws(() => createBudgetLedger({ auditFile }), (e) => e.code === 'AI_PROVIDER_CONFIG_INVALID');
});

test('UT-BG-305: the audit file is append-only JSONL with a monotonic sequence', () => {
  const auditFile = tmpAudit();
  const ledger = createBudgetLedger({ auditFile, limits: { perRunTokens: 1 }, now: fixedNow });
  ledger.recordUsage(usage());
  assert.throws(() => ledger.checkBudget('run-1'), (e) => e.code === 'AI_BUDGET_EXCEEDED');
  const lines = fs.readFileSync(auditFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 2);
  assert.deepEqual(lines.map((l) => l.seq), [1, 2]);
  assert.ok(lines.every((l) => typeof l.agentRunId === 'string' && l.agentRunId.length > 0));
});

test('UT-BG-306: the handlers expose contract, runs and one run; unknown paths 404, wrong method 405', async () => {
  const ledger = createBudgetLedger({ auditFile: tmpAudit(), now: fixedNow });
  ledger.recordUsage(usage());
  const handlers = createBudgetHandlers({ ledger });
  const contract = await handlers.handle({ method: 'GET', pathname: '/api/ai/budget/contract' });
  assert.equal(contract.status, 200);
  assert.equal(contract.body.contract, BUDGET_CONTRACT_VERSION);
  const runs = await handlers.handle({ method: 'GET', pathname: '/api/ai/budget/runs' });
  assert.equal(runs.body.runs.length, 1);
  const run = await handlers.handle({ method: 'GET', pathname: '/api/ai/budget/runs/run-1' });
  assert.equal(run.status, 200);
  assert.equal(run.body.totals.calls, 1);
  assert.equal((await handlers.handle({ method: 'GET', pathname: '/api/ai/budget/nope' })).status, 404);
  assert.equal((await handlers.handle({ method: 'POST', pathname: '/api/ai/budget/runs' })).status, 405);
});

test('UT-BG-307: handler errors map through the published status table', async () => {
  const handlers = createBudgetHandlers({
    ledger: {
      queryRun() { const e = new Error('AI_BUDGET_EXCEEDED: spent'); e.code = 'AI_BUDGET_EXCEEDED'; throw e; },
      listRuns() { return []; },
    },
  });
  const answer = await handlers.handle({ method: 'GET', pathname: '/api/ai/budget/runs/x' });
  assert.equal(answer.status, 429);
  assert.equal(answer.body.error, 'AI_BUDGET_EXCEEDED');
});

test('UT-BG-308: the handlers need a real ledger', () => {
  assert.throws(() => createBudgetHandlers({}), (e) => e.code === 'AI_PROVIDER_CONFIG_INVALID');
});

test('UT-BG-309: the contract publishes the policies without secrets or paths', () => {
  const described = describeBudgetContract();
  assert.equal(described.contract, BUDGET_CONTRACT_VERSION);
  assert.deepEqual(described.errorCodes, [...BUDGET_ERROR_CODES]);
  assert.deepEqual(described.limitKeys, ['perRunTokens', 'perRunCostUsd', 'globalTokens', 'globalCostUsd']);
  assert.ok(described.accountingPolicy.includes('WHITELIST'));
  assert.ok(described.abortPolicy.includes('AbortSignal'));
  assert.ok(!JSON.stringify(described).includes(os.tmpdir()));
});