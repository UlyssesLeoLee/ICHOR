/**
 * ATS-414 ｜ 模型额度/Token 预算、费用与可中断执行
 *
 * 预算是**执行闸门**，不是事后报表（docs/49）：
 *
 *   - 每次模型调用**之前**先判额度：达限额即中止，抛结构化的
 *     `AI_BUDGET_EXCEEDED`（走 ATS-403 既有错误分类；不可回退——换提供商
 *     不会让预算变多）；
 *   - 每次调用**之后**按 AgentRun 记账：token 用量、费用估算、模型/提供方、
 *     时间戳，落盘为 JSONL 审计日志；
 *   - 中断信号（AbortSignal）一到即中止等待，抛 `AI_RUN_ABORTED`；
 *   - 查询按 AgentRun 隔离：`queryRun()` / `listRuns()`，另有框架无关的
 *     `createBudgetHandlers()` 供集成者挂 Bridge 路由（本模块不改
 *     server/index.mjs）。
 *
 * 三条硬规则：
 *
 *   1. **AgentRun 是记账的第一维度**：没有 agentRunId 的用量记录被拒绝，
 *      不存在「匿名账」。
 *   2. **审计条目按字段白名单构造**：调用方多给的字段（apiKey、headers、
 *      任意 extras）构造上就写不进日志——密钥不进日志不靠「记得别传」。
 *   3. **进程重启后账还在**：创建台账时重放既有审计文件重建索引。
 */
import fs from 'node:fs';
import path from 'node:path';

import { aiError, AI_STATUS_FOR_CODE } from './errors.mjs';
import { normalizeModelRequest, renderInputs } from './protocols.mjs';

/** 本层的契约版本。 */
export const BUDGET_CONTRACT_VERSION = 'ai-budget/v1';

/** 本模块引入的错误码（已并入 ATS-403 的 AI_ERROR_CODES）。 */
export const BUDGET_ERROR_CODES = Object.freeze(['AI_BUDGET_EXCEEDED', 'AI_RUN_ABORTED']);

/** 限额的合法维度。 */
const LIMIT_KEYS = Object.freeze(['perRunTokens', 'perRunCostUsd', 'globalTokens', 'globalCostUsd']);

/**
 * 确定性的 token 估算：`ceil(chars/4)`。这不是任何提供商的真实 tokenizer，
 * 契约里如实声明（docs/49 §6）；provider 返回真实 usage 时优先采用。
 */
export function estimateTokens(text) {
  return Math.ceil(String(text ?? '').length / 4);
}

function round6(value) {
  return Math.round(value * 1e6) / 1e6;
}

function isNonNegativeInteger(value) {
  return Number.isInteger(value) && value >= 0;
}

/**
 * 创建一个预算台账。
 *
 * @param {object} options
 * @param {string} options.auditFile  审计日志路径（JSONL，追加写）
 * @param {object} [options.limits]   { perRunTokens, perRunCostUsd, globalTokens, globalCostUsd }
 * @param {object} [options.prices]   价目表：{ "provider/model" | model | provider: { promptPer1k, completionPer1k } }（USD/1K token）
 * @param {Function} [options.now]    当前时间（毫秒），测试注入
 */
export function createBudgetLedger({ auditFile, limits = {}, prices = {}, now = () => Date.now() } = {}) {
  if (typeof auditFile !== 'string' || !auditFile.trim()) {
    throw aiError('AI_PROVIDER_CONFIG_INVALID', 'auditFile is required: usage that is not recorded is not accounted');
  }
  for (const [key, value] of Object.entries(limits)) {
    if (!LIMIT_KEYS.includes(key)) {
      throw aiError('AI_PROVIDER_CONFIG_INVALID', `unknown budget limit ${key}`, { allowed: [...LIMIT_KEYS] });
    }
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      throw aiError('AI_PROVIDER_CONFIG_INVALID', `the limit ${key} must be a positive number`);
    }
  }
  for (const [key, value] of Object.entries(prices)) {
    if (!value || typeof value.promptPer1k !== 'number' || typeof value.completionPer1k !== 'number'
      || value.promptPer1k < 0 || value.completionPer1k < 0) {
      throw aiError('AI_PROVIDER_CONFIG_INVALID', `the price entry ${key} needs promptPer1k/completionPer1k >= 0`);
    }
  }

  /** 全部审计条目（内存索引；磁盘上的 JSONL 是权威记录）。 */
  const entries = [];
  let seq = 0;

  // Replay: a restart must not lose the account. A corrupt line is refused
  // loudly rather than silently skipped -- a half-read account is worse
  // than no account.
  if (fs.existsSync(auditFile)) {
    const text = fs.readFileSync(auditFile, 'utf8');
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        throw aiError('AI_PROVIDER_CONFIG_INVALID', 'the budget audit log carries a corrupt line', { auditFile });
      }
      entries.push(entry);
      if (Number.isInteger(entry.seq) && entry.seq > seq) seq = entry.seq;
    }
  }

  function nextSeq() {
    seq += 1;
    return seq;
  }

  function append(entry) {
    fs.mkdirSync(path.dirname(auditFile), { recursive: true });
    fs.appendFileSync(auditFile, `${JSON.stringify(entry)}\n`, 'utf8');
    entries.push(entry);
    return entry;
  }

  /** AgentRun 是记账的第一维度：没有它就没有账。 */
  function requireRunId(agentRunId) {
    if (typeof agentRunId !== 'string' || !agentRunId.trim()) {
      fail('AI_PROVIDER_REQUEST_INVALID', 'agentRunId is required: usage without an AgentRun dimension is not recorded');
    }
    return agentRunId;
  }

  function fail(code, message, details) {
    throw aiError(code, message, details);
  }

  function callsOf(agentRunId) {
    return entries.filter((e) => e.event === 'model.call' && e.agentRunId === agentRunId);
  }

  function allCalls() {
    return entries.filter((e) => e.event === 'model.call');
  }

  function totalsOf(calls) {
    const totals = { calls: calls.length, promptTokens: 0, completionTokens: 0, totalTokens: 0, costUsd: 0 };
    for (const call of calls) {
      totals.promptTokens += call.promptTokens;
      totals.completionTokens += call.completionTokens;
      totals.totalTokens += call.totalTokens;
      totals.costUsd = round6(totals.costUsd + call.costUsd);
    }
    return totals;
  }

  /** 费用估算：价目表命中不了时记 0 并标 priced:false——不冒充算过价。 */
  function estimateCost({ provider, model, promptTokens, completionTokens }) {
    const price = prices[`${provider}/${model}`] ?? prices[model] ?? prices[provider] ?? null;
    if (!price) return { costUsd: 0, priced: false };
    return {
      costUsd: round6((promptTokens / 1000) * price.promptPer1k + (completionTokens / 1000) * price.completionPer1k),
      priced: true,
    };
  }

  /**
   * 记一笔用量。**条目按字段白名单构造**：`usage` 里多出来的字段
   * （apiKey、headers、任意 extras）不进日志。
   */
  function recordUsage(usage = {}) {
    const agentRunId = requireRunId(usage.agentRunId);
    const provider = usage.provider;
    const model = usage.model === undefined ? '' : usage.model;
    if (typeof provider !== 'string' || !provider.trim()) {
      fail('AI_PROVIDER_REQUEST_INVALID', 'provider is required on a usage record');
    }
    if (typeof model !== 'string') {
      fail('AI_PROVIDER_REQUEST_INVALID', 'model must be a string');
    }
    const promptTokens = usage.promptTokens;
    const completionTokens = usage.completionTokens;
    if (!isNonNegativeInteger(promptTokens) || !isNonNegativeInteger(completionTokens)) {
      fail('AI_PROVIDER_REQUEST_INVALID', 'promptTokens/completionTokens must be non-negative integers');
    }
    let costUsd;
    let priced;
    if (usage.costUsd !== undefined) {
      if (typeof usage.costUsd !== 'number' || !Number.isFinite(usage.costUsd) || usage.costUsd < 0) {
        fail('AI_PROVIDER_REQUEST_INVALID', 'costUsd must be a non-negative number');
      }
      costUsd = round6(usage.costUsd);
      priced = true;
    } else {
      ({ costUsd, priced } = estimateCost({ provider, model, promptTokens, completionTokens }));
    }
    // The whitelist. Every field of the entry is named here; nothing else
    // from `usage` is carried over. This is why a secret cannot enter the log.
    const entry = {
      seq: nextSeq(), event: 'model.call', agentRunId, provider, model,
      promptTokens, completionTokens, totalTokens: promptTokens + completionTokens,
      costUsd, priced, timestamp: now(),
    };
    return append(entry);
  }

  /** 事件条目（拒绝/中断）同样带 AgentRun 维度，同样白名单构造。 */
  function recordEvent(event, { agentRunId, scope = null, dimension = null, limit = null, used = null, phase = null }) {
    requireRunId(agentRunId);
    const entry = { seq: nextSeq(), event, agentRunId, timestamp: now() };
    if (event === 'budget.exceeded') Object.assign(entry, { scope, dimension, limit, used });
    if (event === 'run.aborted') Object.assign(entry, { phase });
    return append(entry);
  }

  /**
   * 限额判定（承重闸）：用量 ≥ 上限即中止。先落审计事件再抛错——
   * 一次被拒绝的执行也要留痕。
   */
  function enforce({ agentRunId, scope, dimension, limit, used }) {
    if (used >= limit) {
      recordEvent('budget.exceeded', { agentRunId, scope, dimension, limit, used });
      throw aiError('AI_BUDGET_EXCEEDED',
        `the ${dimension} budget (${scope}) is spent: ${used} >= ${limit}`,
        { agentRunId, scope, dimension, limit, used });
    }
  }

  /** 调用前的闸门：Run token → Run 费用 → 全局 token → 全局费用。 */
  function checkBudget(agentRunId) {
    requireRunId(agentRunId);
    const run = totalsOf(callsOf(agentRunId));
    const global = totalsOf(allCalls());
    if (limits.perRunTokens !== undefined) {
      enforce({ agentRunId, scope: 'agent-run', dimension: 'tokens', limit: limits.perRunTokens, used: run.totalTokens });
    }
    if (limits.perRunCostUsd !== undefined) {
      enforce({ agentRunId, scope: 'agent-run', dimension: 'costUsd', limit: limits.perRunCostUsd, used: run.costUsd });
    }
    if (limits.globalTokens !== undefined) {
      enforce({ agentRunId, scope: 'global', dimension: 'tokens', limit: limits.globalTokens, used: global.totalTokens });
    }
    if (limits.globalCostUsd !== undefined) {
      enforce({ agentRunId, scope: 'global', dimension: 'costUsd', limit: limits.globalCostUsd, used: global.costUsd });
    }
    return { ok: true, agentRunId, run, global };
  }

  /** 等待期间监听 abort：信号一到即中止等待（不记账成功用量）。 */
  function waitWithAbort(promise, signal, agentRunId) {
    if (!signal) return promise;
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        recordEvent('run.aborted', { agentRunId, phase: 'during' });
        reject(aiError('AI_RUN_ABORTED', 'the run was aborted while the model call was in flight', { agentRunId }));
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      promise.then(
        (value) => { signal.removeEventListener('abort', onAbort); resolve(value); },
        (error) => { signal.removeEventListener('abort', onAbort); reject(error); },
      );
    });
  }

  /**
   * 一次受预算约束的模型调用：abort 检查 → 限额闸门 → provider 调用
   * （可中断）→ 记账。provider 是 ATS-401/403 形状 `{ id, complete }`。
   */
  async function executeWithBudget({ agentRunId, provider, model, request, signal, deadlineAt, usage } = {}) {
    requireRunId(agentRunId);
    if (!provider || typeof provider.complete !== 'function') {
      fail('AI_PROVIDER_CONFIG_INVALID', 'executeWithBudget needs a provider with complete()');
    }
    if (signal && signal.aborted) {
      recordEvent('run.aborted', { agentRunId, phase: 'before' });
      throw aiError('AI_RUN_ABORTED', 'the run was already aborted', { agentRunId });
    }
    // The gate comes FIRST: over the limit, the provider is never called.
    checkBudget(agentRunId);
    const result = await waitWithAbort(provider.complete(request, { deadlineAt }), signal, agentRunId);
    const normalized = normalizeModelRequest(request);
    const promptTokens = usage?.promptTokens ?? estimateTokens(`${normalized.instructions}\n${renderInputs(normalized.inputs)}`);
    const completionTokens = usage?.completionTokens ?? estimateTokens(result.text);
    const entry = recordUsage({
      agentRunId,
      provider: provider.id,
      model: model ?? provider.config?.model ?? '',
      promptTokens,
      completionTokens,
      costUsd: usage?.costUsd,
    });
    return { text: result.text, provider: provider.id, usage: entry };
  }

  /** 按 AgentRun 查询：调用明细、事件、合计、按模型分组、限额状态。 */
  function queryRun(agentRunId) {
    requireRunId(agentRunId);
    const events = entries.filter((e) => e.agentRunId === agentRunId);
    const calls = callsOf(agentRunId);
    const totals = totalsOf(calls);
    const byModelMap = new Map();
    for (const call of calls) {
      const key = `${call.provider}/${call.model}`;
      if (!byModelMap.has(key)) {
        byModelMap.set(key, { provider: call.provider, model: call.model, calls: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0, costUsd: 0 });
      }
      const group = byModelMap.get(key);
      group.calls += 1;
      group.promptTokens += call.promptTokens;
      group.completionTokens += call.completionTokens;
      group.totalTokens += call.totalTokens;
      group.costUsd = round6(group.costUsd + call.costUsd);
    }
    const global = totalsOf(allCalls());
    const exceeded = (limits.perRunTokens !== undefined && totals.totalTokens >= limits.perRunTokens)
      || (limits.perRunCostUsd !== undefined && totals.costUsd >= limits.perRunCostUsd)
      || (limits.globalTokens !== undefined && global.totalTokens >= limits.globalTokens)
      || (limits.globalCostUsd !== undefined && global.costUsd >= limits.globalCostUsd);
    return {
      agentRunId,
      calls,
      events,
      totals,
      byModel: [...byModelMap.values()],
      limits: { ...limits },
      exceeded,
    };
  }

  /** 全部 AgentRun 的汇总（每个 Run 一条）。 */
  function listRuns() {
    const ids = [...new Set(entries.map((e) => e.agentRunId))];
    return ids.map((agentRunId) => ({ agentRunId, totals: totalsOf(callsOf(agentRunId)) }));
  }

  return Object.freeze({
    auditFile,
    limits: Object.freeze({ ...limits }),
    recordUsage,
    recordEvent,
    checkBudget,
    executeWithBudget,
    queryRun,
    listRuns,
  });
}

/* ------------------------------------------------------------------ */
/* 可接线 handler（集成者挂路由；本模块不改 server/index.mjs）           */
/* ------------------------------------------------------------------ */

/**
 * 框架无关的查询 handler：`handle({ method, pathname }) -> { status, body }`。
 * 集成者把 `/api/ai/budget/*` 转给它即可；错误经 AI_STATUS_FOR_CODE 映射。
 */
export function createBudgetHandlers({ ledger } = {}) {
  if (!ledger || typeof ledger.queryRun !== 'function') {
    throw aiError('AI_PROVIDER_CONFIG_INVALID', 'a budget ledger with queryRun() is required');
  }
  const RUN_PATH = /^\/api\/ai\/budget\/runs\/([^/]+)$/;

  async function handle({ method = 'GET', pathname = '' } = {}) {
    try {
      if (pathname === '/api/ai/budget/contract') {
        if (method !== 'GET') return { status: 405, body: { error: 'METHOD_NOT_ALLOWED' } };
        return { status: 200, body: describeBudgetContract() };
      }
      if (pathname === '/api/ai/budget/runs') {
        if (method !== 'GET') return { status: 405, body: { error: 'METHOD_NOT_ALLOWED' } };
        return { status: 200, body: { runs: ledger.listRuns() } };
      }
      const match = RUN_PATH.exec(pathname);
      if (match) {
        if (method !== 'GET') return { status: 405, body: { error: 'METHOD_NOT_ALLOWED' } };
        return { status: 200, body: ledger.queryRun(decodeURIComponent(match[1])) };
      }
      return { status: 404, body: { error: 'NOT_FOUND' } };
    } catch (error) {
      const code = error && error.code ? error.code : 'AI_PROVIDER_UNKNOWN';
      return {
        status: AI_STATUS_FOR_CODE[code] ?? 500,
        body: { error: code, reason: String(error?.message ?? '').slice(0, 300) },
      };
    }
  }

  return Object.freeze({ handle });
}

/**
 * 契约描述。**不含**任何密钥、端点或本机路径。
 */
export function describeBudgetContract() {
  return {
    contract: BUDGET_CONTRACT_VERSION,
    errorCodes: [...BUDGET_ERROR_CODES],
    statusByCode: {
      AI_BUDGET_EXCEEDED: AI_STATUS_FOR_CODE.AI_BUDGET_EXCEEDED,
      AI_RUN_ABORTED: AI_STATUS_FOR_CODE.AI_RUN_ABORTED,
    },
    limitKeys: [...LIMIT_KEYS],
    accountingPolicy:
      'every usage record and every audit event carries an agentRunId; usage without an AgentRun dimension is refused. Entries are built from a FIELD WHITELIST, so caller extras (keys, headers, anything else) never enter the log.',
    budgetPolicy:
      'the gate runs BEFORE the call: at or over a limit (per-AgentRun or global, tokens or cost) the next call is halted with AI_BUDGET_EXCEEDED and the provider is never reached. The refusal itself is audited.',
    abortPolicy:
      'an AbortSignal halts the wait: before the call (AI_RUN_ABORTED, provider untouched) or while it is in flight (no success usage recorded). Cancelling the underlying HTTP request is the transport layer\'s AbortController/timeout (ATS-403); this module does not claim to recall a request already sent.',
    tokenPolicy:
      'usage reported by the provider wins; otherwise tokens are estimated deterministically as ceil(chars/4) -- not a real tokenizer.',
    costPolicy:
      'cost is an ESTIMATE from the configured price table (USD per 1K tokens, keyed provider/model then model then provider); without a price entry the cost is 0 and priced:false -- it does not pretend to be billed.',
    persistencePolicy:
      'the audit log is append-only JSONL; a new ledger replays it, so per-AgentRun queries survive a restart. A corrupt line is refused loudly.',
    queryPolicy:
      'queryRun(agentRunId) returns the calls, events, totals, byModel groups and limit state of ONE run; listRuns() summarises every run. createBudgetHandlers() exposes these as framework-agnostic handlers for the integrator to mount.',
  };
}