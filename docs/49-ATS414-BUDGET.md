# 49｜ATS-414 模型额度/Token 预算、费用与可中断执行（设计）

- 任务：ATS-414（S4 / v0.4.0 / 模型 / P1 / 4 人日）
- 验收（WBS 原文）：**达到限额会中止；费用和模型调用可以按 AgentRun 查询。**
- 前置：ATS-403（模型 API 适配层，已交付，待审核）。
- 交付物：`server/ai/budget.mjs` + `tests/ats414-*.test.mjs` + 本设计 + 证据目录。
- 泳道纪律：只动 `server/ai/**`（除 `triage.mjs`）与自己的测试/文档/证据面；
  **不改 `server/index.mjs`**——查询面以「模块级 API + 可接线 handler 导出」
  交付，Bridge 挂路由由集成者完成。

## 1. 立场

预算是**执行闸门**，不是事后报表：每一次模型调用**之前**先判额度，
达限额即中止（结构化 `AI_BUDGET_EXCEEDED`，走 ATS-403 既有错误分类）；
每一次调用**之后**按 AgentRun 记账（token 用量、费用估算、模型/提供方、
时间戳），记账**落盘为审计日志**，且日志**不含密钥明文**。

三条硬规则：

1. **AgentRun 是记账的第一维度。** 没有 `agentRunId` 的用量记录被拒绝
   （不存在「匿名账」）；查询按 AgentRun 隔离——一个 Run 的账不会混进
   另一个 Run。
2. **审计条目按字段白名单构造。** 调用方多给的字段（`apiKey`、`headers`、
   任意 extras）**不进日志**——密钥不进日志不是靠「记得别传」，而是
   构造上就写不进去。
3. **中止是结构化错误。** 超限 → `AI_BUDGET_EXCEEDED`（不可回退：换提供商
   不会让预算变多）；中断信号 → `AI_RUN_ABORTED`。两个码加入 ATS-403 的
   `AI_ERROR_CODES` / `AI_STATUS_FOR_CODE` / `explainAiError`，与既有
   `AI_*` 同一套分类、同一张状态表。

## 2. 模块面（`server/ai/budget.mjs`，契约 `ai-budget/v1`）

### 2.1 台账 `createBudgetLedger({ auditFile, limits, prices, now })`

- `auditFile`：审计日志路径（JSONL，一行一条）。创建时若文件已存在则
  **重放**重建索引——进程重启后按 AgentRun 的查询仍然完整（IT 实测）。
- `limits`：`{ perRunTokens, perRunCostUsd, globalTokens, globalCostUsd }`，
  均可选、正数。每 AgentRun 上限与全局上限同时生效。
- `prices`：价目表 `{ "provider/model" | model | provider: { promptPer1k,
  completionPer1k } }`（USD/1K token）。命中不了价目时费用记 0 并标
  `priced: false`——**不冒充算过价**。
- `recordUsage({ agentRunId, provider, model, promptTokens, completionTokens,
  costUsd? })`：校验 → 白名单构造条目 → 追加 JSONL → 更新索引。
  token 数必须是非负整数；`agentRunId` 必须非空。
- `checkBudget(agentRunId)`：按「Run token → Run 费用 → 全局 token →
  全局费用」顺序判定；**用量 ≥ 上限即拒绝下一次调用**，抛
  `AI_BUDGET_EXCEEDED`（details 带 scope/dimension/limit/used/agentRunId），
  并先落一条 `budget.exceeded` 审计事件。
- `executeWithBudget({ agentRunId, provider, model?, request, signal?,
  deadlineAt?, usage? })`：一次受预算约束的模型调用——
  1. `signal.aborted` → 审计 `run.aborted` + 抛 `AI_RUN_ABORTED`；
  2. `checkBudget`（超限即中止，**provider 不会被调用**——IT 用注入
     spy 实测）；
  3. 调用 provider（ATS-401/403 形状 `{ id, complete }`），等待期间
     监听 abort：信号一到即中止等待并抛 `AI_RUN_ABORTED`；
  4. 成功后记账：用量优先取 provider 返回的 `usage`，否则用确定性
     估算 `ceil(chars/4)`（请求侧渲染文本 + 响应文本）；费用优先取
     显式 `costUsd`，否则按价目表估算；
  5. 返回 `{ text, provider, usage: 条目 }`。本次调用把用量推过上限时，
     **下一次**调用在闸门处被拒——「达到限额会中止」落在执行链上。
- 查询：`queryRun(agentRunId)` → `{ agentRunId, calls, events, totals,
  byModel, limits, exceeded }`；`listRuns()` → 全部 Run 的汇总。
  `totals` 含 `calls/promptTokens/completionTokens/totalTokens/costUsd`。

### 2.2 审计日志

- JSONL 追加写；条目形状（`model.call`）：
  `{ seq, event, agentRunId, provider, model, promptTokens, completionTokens,
  totalTokens, costUsd, priced, timestamp }`。
- 事件条目（`budget.exceeded` / `run.aborted`）同样带 `agentRunId`。
- **白名单构造**：条目字段在代码里逐个列出，调用方的其余字段一律丢弃；
  日志里不可能出现密钥明文（变异负控 M3 证明这条是承重的）。

### 2.3 可接线 handler 导出（集成者挂路由）

`createBudgetHandlers({ ledger })` 返回框架无关的
`handle({ method, pathname }) -> { status, body }`：

| 方法与路径 | 语义 |
|---|---|
| `GET /api/ai/budget/contract` | 契约描述（错误码、状态表、策略） |
| `GET /api/ai/budget/runs` | 全部 AgentRun 的用量汇总 |
| `GET /api/ai/budget/runs/{agentRunId}` | 单个 AgentRun 的调用明细、事件与费用 |

错误经 `AI_STATUS_FOR_CODE` 映射（`AI_BUDGET_EXCEEDED` → 429，
`AI_RUN_ABORTED` → 499，沿用「客户端已取消」的 nginx 惯例）。
集成者在 `server/index.mjs` 里把 `/api/ai/budget/*` 转给 `handle()` 即可；
本泳道不改该文件，IT 用独立 http server 接线同一 handler 实测。

## 3. 错误分类的扩展（`errors.mjs` / `fallback.mjs`）

- `AI_ERROR_CODES` 追加 `AI_BUDGET_EXCEEDED`、`AI_RUN_ABORTED`；
- 两者**都不可回退**（`RETRYABLE_AI_ERROR_CODES` 不变）：预算用尽或
  用户取消，换提供商再试一次只会再失败一次，还多烧一次调用；
- `AI_STATUS_FOR_CODE`：429 / 499；`explainAiError` 各加一条解释。
- 既有 UT（逐码遍历解释与可回退性）自动覆盖新码。

## 4. 中断的边界（如实声明）

`executeWithBudget` 的中断是**等待层面**的：abort 一到，调用方立刻拿到
`AI_RUN_ABORTED`，不再等待、不记账成功用量。底层 HTTP 请求的取消由
传输层的 AbortController/超时负责（ATS-403 已有）；本模块不假装能
「撤回」已经发出的请求。已发生的费用以 provider 侧为准。

## 5. 测试与变异负控

- UT `tests/ats414-budget.test.mjs`：记账校验、白名单、费用估算、
  限额判定（Run/全局 × token/费用）、查询隔离、重启重放、abort。
- IT `tests/ats414-budget-it.test.mjs`：真实文件落盘 + 真实 http server
  接线 handler（`freePort()`，无端口字面量）+ `createAiProvider` +
  mock transport 全链；超限后 provider spy 未被调用；重启后按 Run 查询。
- 变异负控 `tests/ats414-budget-mutation.test.mjs`：
  - M1 超限不中止（闸门去掉）→ 必须变红；
  - M2 审计缺 AgentRun 维度（匿名账被放行）→ 必须变红；
  - M3 密钥进日志（白名单改为透传 extras）→ 必须变红；
  - M4 abort 被忽略（已取消仍执行）→ 必须变红；
  - M5 查询混账（按 Run 查询返回全局）→ 必须变红。

## 6. 明确不做（边界）

- 不做真实计费对账（费用是**估算**，价目表由调用方配置；无价目记 0
  并标 `priced:false`）。
- 不挂 Bridge 路由（不改 `server/index.mjs`）；不做跨进程并发写同一
  审计文件的锁（单 Bridge 进程口径，与数据目录单实例锁 ATS-207 一致）。
- 不调用真实模型服务；token 估算是确定性的 `ceil(chars/4)`，不是
  各提供商的真实 tokenizer。