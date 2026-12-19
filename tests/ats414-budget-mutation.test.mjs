/**
 * ATS-414 -- the MUTATION NEGATIVE CONTROL of the budget gate.
 *
 * A copy of server/ai/budget.mjs is mutated in a temp directory (the
 * repository's own source is never touched); each mutation is the lie
 * the module must not tell, and each test asserts BOTH the mutated
 * behaviour (the lie appears) and the clean behaviour (the lie is refused):
 *
 *   M1  the limit gate is removed        -> execution continues over the
 *                                           limit (超限不中止);
 *   M2  the AgentRun requirement is      -> an anonymous usage record is
 *       dropped                             accepted (审计缺 AgentRun 维度);
 *   M3  the whitelist is replaced by a   -> a caller-supplied secret lands
 *       pass-through                        in the audit log (密钥进日志);
 *   M4  the abort check is removed       -> a cancelled run still executes;
 *   M5  the per-run filter is removed    -> one run's query returns another
 *                                           run's calls (查询混账).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { createBudgetLedger } from '../server/ai/budget.mjs';

const root = path.resolve(import.meta.dirname, '..');
const SRC = path.join(root, 'server', 'ai', 'budget.mjs');
const AI_DIR_URL = pathToFileURL(path.join(root, 'server', 'ai')).href;

let counter = 0;
function tmpAudit() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats414-mut-'));
  counter += 1;
  return path.join(dir, `audit-${counter}.jsonl`);
}

async function mutated(pairs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats414-mutmod-'));
  let text = fs.readFileSync(SRC, 'utf8').replace(/\r\n/g, '\n'); // CRLF checkout vs LF blob
  for (const [from, to] of pairs) {
    if (!text.includes(from)) throw new Error(`the mutation anchor is not in the source: ${from}`);
    text = text.replace(from, to);
  }
  text = text.replace(/from '\.\//g, `from '${AI_DIR_URL}/`);
  const file = path.join(dir, 'budget.mjs');
  fs.writeFileSync(file, text, 'utf8');
  return import(`${pathToFileURL(file).href}?v=${Date.now()}-${Math.random()}`);
}

function usage(overrides = {}) {
  return { agentRunId: 'run-1', provider: 'p1', model: 'm1', promptTokens: 100, completionTokens: 50, ...overrides };
}

function okProvider() {
  return { id: 'p1', config: { model: 'm1' }, async complete() { return { text: 'answer' }; } };
}

test('M1: without the gate, execution continues over the limit (must be red)', async () => {
  const mod = await mutated([['    if (used >= limit) {', '    if (false && used >= limit) {']]);
  const limits = { perRunTokens: 10 };
  const bad = mod.createBudgetLedger({ auditFile: tmpAudit(), limits });
  bad.recordUsage(usage({ promptTokens: 10, completionTokens: 0 }));
  // The mutated gate lets the over-limit call through.
  const result = await bad.executeWithBudget({ agentRunId: 'run-1', provider: okProvider(), request: {} });
  assert.equal(result.text, 'answer');
  // The clean gate halts it.
  const clean = createBudgetLedger({ auditFile: tmpAudit(), limits });
  clean.recordUsage(usage({ promptTokens: 10, completionTokens: 0 }));
  await assert.rejects(() => clean.executeWithBudget({ agentRunId: 'run-1', provider: okProvider(), request: {} }),
    (e) => e.code === 'AI_BUDGET_EXCEEDED');
});

test('M2: without the AgentRun requirement, an anonymous account is accepted (must be red)', async () => {
  const mod = await mutated([[
    "      fail('AI_PROVIDER_REQUEST_INVALID', 'agentRunId is required: usage without an AgentRun dimension is not recorded');",
    "      return 'anonymous';",
  ]]);
  const bad = mod.createBudgetLedger({ auditFile: tmpAudit() });
  const entry = bad.recordUsage({ provider: 'p1', promptTokens: 1, completionTokens: 1 });
  assert.equal(entry.agentRunId, 'anonymous', 'the mutation did not create an anonymous account');
  // The clean ledger refuses the anonymous record.
  const clean = createBudgetLedger({ auditFile: tmpAudit() });
  assert.throws(() => clean.recordUsage({ provider: 'p1', promptTokens: 1, completionTokens: 1 }),
    (e) => e.code === 'AI_PROVIDER_REQUEST_INVALID');
});

test('M3: with a pass-through instead of the whitelist, the secret lands in the log (must be red)', async () => {
  const SECRET = 'sk-mutation-secret';
  const mod = await mutated([[
    '      costUsd, priced, timestamp: now(),\n    };',
    '      costUsd, priced, timestamp: now(), ...usage,\n    };',
  ]]);
  const badFile = tmpAudit();
  const bad = mod.createBudgetLedger({ auditFile: badFile });
  bad.recordUsage(usage({ apiKey: SECRET }));
  assert.ok(fs.readFileSync(badFile, 'utf8').includes(SECRET), 'the mutation did not leak the secret');
  // The clean whitelist keeps it out.
  const cleanFile = tmpAudit();
  const clean = createBudgetLedger({ auditFile: cleanFile });
  clean.recordUsage(usage({ apiKey: SECRET }));
  assert.ok(!fs.readFileSync(cleanFile, 'utf8').includes(SECRET));
});

test('M4: without the abort check, a cancelled run still executes (must be red)', async () => {
  const mod = await mutated([
    ['    if (signal && signal.aborted) {', '    if (false && signal && signal.aborted) {'],
    ['      if (signal.aborted) {\n        onAbort();\n        return;\n      }',
     '      if (false && signal.aborted) {\n        onAbort();\n        return;\n      }'],
  ]);
  const controller = new AbortController();
  controller.abort();
  const bad = mod.createBudgetLedger({ auditFile: tmpAudit() });
  const result = await bad.executeWithBudget({
    agentRunId: 'run-1', provider: okProvider(), request: {}, signal: controller.signal,
  });
  assert.equal(result.text, 'answer', 'the mutation did not execute the cancelled run');
  // The clean gate refuses it.
  const clean = createBudgetLedger({ auditFile: tmpAudit() });
  await assert.rejects(() => clean.executeWithBudget({
    agentRunId: 'run-1', provider: okProvider(), request: {}, signal: controller.signal,
  }), (e) => e.code === 'AI_RUN_ABORTED');
});

test('M5: without the per-run filter, one run\'s query returns another run\'s calls (must be red)', async () => {
  const mod = await mutated([[
    "    return entries.filter((e) => e.event === 'model.call' && e.agentRunId === agentRunId);",
    "    return entries.filter((e) => e.event === 'model.call');",
  ]]);
  const bad = mod.createBudgetLedger({ auditFile: tmpAudit() });
  bad.recordUsage(usage({ agentRunId: 'run-A' }));
  bad.recordUsage(usage({ agentRunId: 'run-B' }));
  const mixed = bad.queryRun('run-A');
  assert.equal(mixed.totals.calls, 2, 'the mutation did not mix the accounts');
  // The clean query isolates the runs.
  const clean = createBudgetLedger({ auditFile: tmpAudit() });
  clean.recordUsage(usage({ agentRunId: 'run-A' }));
  clean.recordUsage(usage({ agentRunId: 'run-B' }));
  assert.equal(clean.queryRun('run-A').totals.calls, 1);
  assert.ok(clean.queryRun('run-A').calls.every((c) => c.agentRunId === 'run-A'));
});