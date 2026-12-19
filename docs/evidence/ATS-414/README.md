# ATS-414 evidence｜模型额度/Token 预算、费用与可中断执行

本目录是 ATS-414 的实测证据。日志头部写明它描述的 commit 锚点与
node/platform；测试零依赖（`node --test`，仓库无 node_modules）。

## 复现

```bash
node --test tests/ats414-budget.test.mjs           # UT 33 例
node --test tests/ats414-budget-it.test.mjs        # 全链 IT 8 例
node --test tests/ats414-budget-mutation.test.mjs  # 变异负控 5 例
node --test tests/ai-adapter.test.mjs tests/ai-api.test.mjs tests/agent.test.mjs tests/agent-api.test.mjs tests/ats404-planner.test.mjs tests/ats404-planner-it.test.mjs tests/ats404-planner-mutation.test.mjs  # 回归

# WBS 行同步（只在副本上自验；真实 docs/WBS.xlsx 由集成者统一写）
cp docs/WBS.xlsx .wbs-copy.xlsx
python tools/update_wbs_ats414.py --xlsx .wbs-copy.xlsx   # 连跑两遍逐字节相同
```

## 日志

| 文件 | 内容 | 结果 |
|---|---|---|
| `01-budget-ut.log` | UT 33 例（记账校验、白名单、费用估算、四类限额、查询隔离、重启重放、abort、handler） | **33 pass / 0 fail** |
| `02-budget-it.log` | 全链 IT 8 例（真实 JSONL 落盘 + 真实 http server 接线导出的 handler + createAiProvider/mock transport；freePort，无端口字面量） | **8 pass / 0 fail** |
| `03-budget-mutation.log` | 变异负控 5 例（M1 超限不中止 / M2 匿名账 / M3 密钥进日志 / M4 忽略 abort / M5 查询混账） | **5 pass / 0 fail（5/5 变红）** |
| `04-regression-ats401-403-404.log` | ATS-401/403 回归 + ATS-404 全部测试（errors.mjs 扩了两个错误码后的全量定向回归） | **253 pass / 0 fail** |
| `05-wbs-copy-verify.log` | 更新器副本自验：两遍逐字节相同、与 ATS-404/ATS-218 更新器任意顺序共存、总览派生一致、真实 WBS 未被写 | **RESULT: OK** |

## 这些日志证明了什么

- **达到限额会中止**：闸门前置，超限后 provider **实测未被调用**（注入
  spy 计数）；中止是结构化 `AI_BUDGET_EXCEEDED`（并入 ATS-403 错误分类，
  429、不可回退），拒绝本身落 `budget.exceeded` 审计事件。
  每 AgentRun 与全局 × token/费用 四类限额都实测。
- **费用和模型调用可以按 AgentRun 查询**：`queryRun`/`listRuns` 模块级
  API + `createBudgetHandlers` 导出，IT 用真实 http server 接线同一
  handler 查询；查询按 Run 隔离（变异负控 M5 证明隔离是承重的）。
- **审计不含密钥**：条目按字段白名单构造，调用方 extras（apiKey 等）
  构造上写不进日志；IT 里真实解析出的密钥也不在磁盘上（M3 负控证明
  白名单是承重的）。
- **可中断**：AbortSignal 在调用前与等待中都实测中止（`AI_RUN_ABORTED`，
  499），中断不记成功用量，落 `run.aborted` 事件。
- **重启不丢账**：新台账重放既有 JSONL，按 Run 查询结果与重启前一致，
  序号续接。

## 边界（没有证明什么）

- **未用真实模型服务与真实凭据端到端验证**：全部走 mock transport；
  不发起任何真实外网调用。
- 费用是**估算**（价目表 USD/1K token），不是真实计费对账；无价目记 0
  并标 `priced:false`。token 估算是确定性 `ceil(chars/4)`，不是各提供商
  的真实 tokenizer；provider 返回真实 usage 时优先采用。
- 中断是**等待层面**的：已发出的 HTTP 请求的取消由传输层的
  AbortController/超时负责（ATS-403），本模块不声称能撤回已发出的请求。
- **未挂 Bridge 路由**：本泳道不改 `server/index.mjs`；交付面是模块级
  API + 可接线 handler（`GET /api/ai/budget/contract|runs|runs/{agentRunId}`），
  接线属集成者。
- 跨进程并发写同一审计文件无锁（单 Bridge 进程口径，与 ATS-207 单实例锁
  一致）。
- 本目录不含校验和日志（CHECKSUMS 由集成者统一重算）。