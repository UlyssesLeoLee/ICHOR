# 68｜ATS-408 人工审批→类型检查→运行→Git 审核闭环（设计，泳道 A）

- 任务：ATS-408（W6 波次1 泳道 A / BE / P1 / 6 人日 / FR-024,FR-025 / IT,ST）
- 契约（与泳道 B 共同锁定）：`ai-approval-loop/v1`（见 `docs/68-DEV-WBS-2026-12-W6.md` §2）
- 基线：`99b9562`；上游：ATS-407 `ai-diff-review/v1` 的 `review`（`digest`、`defaultDisposition:'not-adopted'`）与 ATS-406 `worktree-candidate/v1`
- 独占文件面：`server/ai/approval/**`、`tests/ats408-approval.test.mjs`、
  `tests/ats408-approval-it.test.mjs`、`tests/ats408-mutation.test.mjs`、
  `tools/ats408-probes/**`、`docs/68-ATS408-APPROVAL-LOOP.md`、
  `docs/evidence/ATS-408/01`–`05`、`tools/update_wbs_ats408.py`、
  `tools/wbs_common.py` MARKERS 增补（仅 `【ATS-408】`）、
  `.quality/docs/server/ai/approval/**`、`.quality/test-design/server/ai/approval/**` 及设计文档双登记。
  共享文件 `server/index.mjs`、`server/core.mjs`、`apps/studio/**`、`docs/WBS.xlsx`、
  `CHECKSUMS.sha256`、`docs/00-INDEX.md`、`docs/16-BASELINE-ADR.md`、
  `docs/68-DEV-WBS-2026-12-W6.md` 及任何已有测试文件一律禁改。

## 1. 立场与不可逾越的边界

1. **审批权只属于人**。AI / provider / planner / generator / runner 一律不得批准、驳回或撤销后自批；
   `approver` 与 `producedBy` 经规范化（trim、折叠内部空白、小写）后不得相同，否则
   `APPROVAL_LOOP_SELF_APPROVAL_FORBIDDEN`；任何 `actor.kind !== 'human'` 或不在 `approvers`
   human 白名单内的审批一律 `APPROVAL_LOOP_AI_APPROVAL_FORBIDDEN` / `APPROVAL_LOOP_APPROVER_INVALID`。
2. **审批绑定确切审查结果**。`createApprovalSession` 复算 ATS-407 `reviewDigest(review)` 并校验
   `contract='ai-diff-review/v1'`、`defaultDisposition='not-adopted'`、`review.digest` 与复算一致；
   `approveSession` 必须提交匹配的 `reviewDigest`（`APPROVAL_LOOP_REVIEW_DIGEST_MISMATCH`），
   且每个后续步骤事件都携带该 `reviewDigest`；审查对象变化即旧批准失效。
3. **未经审批零步骤**。未进入 `approved` 及之后合法状态时，typecheck / test-run / git-review 的
   启动入口一律 `APPROVAL_LOOP_NOT_APPROVED`（handler 400）。
4. **全程留痕且防篡改**。审批与每个步骤的「开始/结束」都追加不可变事件；事件含单调 `seq`、
   `prevEventDigest`、`eventDigest = sha256(canonicalJson(eventWithoutDigest))`，首事件
   `prevEventDigest='0'.repeat(64)`；`replayEvents(events)` 从创世事件重放出唯一状态与 `digest`，
   任何增删改均抛 `APPROVAL_LOOP_EVENT_CHAIN_INVALID` 或 `APPROVAL_LOOP_STATE_INVALID`。
5. **主工作区零写入**。核心模块纯内存、仅依赖 `node:crypto`，无 `node:fs` / `node:child_process` /
   网络；步骤执行由调用方注入 runner，IT 在 `os.tmpdir()` 隔离目录真跑 `node --check`、
   `node --test` 与只读 `git status`/`git diff`。`autoMerge()` / `applyToMain()` /
   `commitCandidate()` 恒抛 `APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN`；handler 的
   `POST /api/approval-loop/auto-merge` 恒 403。Git 审核是**只读审计 + 人工合入交接**，
   永不 stage / commit / merge / push。
6. **证据不回显绝对路径**。事件与 HTTP 响应只包含结构化摘要、相对路径与可复算 digest；
   `evidenceRefs` 逐条 `{kind,label,value,source}`，含绝对路径、UNC、盘符或外部链接的载荷一律
   `APPROVAL_LOOP_EVIDENCE_INVALID`。
7. **无静默通过**。未注入某步骤 runner 时返回 `APPROVAL_LOOP_STEP_UNAVAILABLE`（400），
   绝不把「没有执行」记为通过；`outcome` 只能由 runner 的实际运行结果驱动。

## 2. 模块布局与公开 API

| 文件 | 职责 |
|---|---|
| `server/ai/approval/contract.mjs` | 契约常量、错误码、状态与迁移表、`fail()`、`isPlainObject()`、`canonicalJson()`、`sha256Hex()`、`deepFreeze()`、`describeApprovalLoopContract()` |
| `server/ai/approval/evidence.mjs` | 安全文本/值、`evidenceRefs` 与步骤结果校验 |
| `server/ai/approval/events.mjs` | `eventDigestOf()`、`appendEvent()`、`replayEvents()`、`assertSessionIntegrity()` |
| `server/ai/approval/model.mjs` | `createApprovalSession()`、`approveSession()`、`rejectSession()`、`revokeSession()`、`startStep()`、`finishStep()`、三个恒拒落地入口，并转出核心 API |
| `server/ai/approval/handler.mjs` | `createApprovalLoopHandler({runners?, store?})`：真实 HTTP 路由与脱敏 |
| `server/ai/approval/index.mjs` | 集成者统一入口（barrel re-export） |

所有模块仅依赖 `node:crypto`，静态守护 `tools/ats408-probes/no-auto-merge.mjs` 做正控与 `--inject` 负控。

```js
APPROVAL_LOOP_CONTRACT_VERSION = 'ai-approval-loop/v1'
APPROVAL_LOOP_ERROR_CODES = Object.freeze([...])
describeApprovalLoopContract()                 -> 无绝对路径/密钥的契约描述
createApprovalSession({review, approvers, producedBy}) -> session
approveSession(session, {approver, reviewDigest, reason}) -> session
rejectSession(session, {approver, reason})      -> session
revokeSession(session, {approver, reason})      -> session
startStep(session, {step, actor})               -> session
finishStep(session, {step, actor, outcome, summary, evidenceRefs, checks?}) -> session
replayEvents(events, expectedDigest?)           -> {session, digest}
autoMerge() / applyToMain() / commitCandidate() -> always throws APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN
createApprovalLoopHandler({runners?, store?})   -> async (req, res) => boolean
```

## 3. 状态机与事件契约

### 3.1 确定性与创世

- `normalizeActorId(v)`：trim + 折叠内部空白 + 小写；`approvers` 为非空 human 白名单字符串数组，
  规范化去重排序并冻结；`producedBy` 为非空字符串并规范化。
- `genesisPayload = {contract, reviewDigest, producedBy, approvers}`；
  `sessionId = 'al_' + sha256Hex(canonicalJson(genesisPayload)).slice(0,24)`，无时钟/随机。
- 创世事件 seq=1：`type='session-created'`，`from=null`，`to='pending-approval'`，
  `actor={kind:'ai', id: producedBy}`，`prevEventDigest='0'.repeat(64)`，
  `payload={contract, sessionId, reviewDigest, producedBy, approvers, reviewContract:'ai-diff-review/v1', defaultDisposition:'not-adopted'}`。
- `session = {contract, sessionId, state, reviewDigest, producedBy, approvers, events, digest}`
  （`closed` 时另带 `handoff`）；`session.digest = sha256Hex(canonicalJson(sessionWithoutDigest))`，
  整体深冻结；`replayEvents(session.events)` 得到相同 `digest`。

### 3.2 状态集合与合法迁移

| 当前状态 | 允许目标状态 | 触发事件 |
|---|---|---|
| `pending-approval` | `approved` / `rejected` / `revoked` | `approval-granted` / `approval-rejected` / `session-revoked` |
| `approved` | `typecheck-running` / `revoked` | `step-started` / `session-revoked` |
| `typecheck-running` | `typecheck-passed` / `typecheck-failed` / `revoked` | `step-passed` / `step-failed` / `session-revoked` |
| `typecheck-passed` | `test-running` / `revoked` | `step-started` / `session-revoked` |
| `test-running` | `test-passed` / `test-failed` / `revoked` | `step-passed` / `step-failed` / `session-revoked` |
| `test-passed` | `git-review-running` / `revoked` | `step-started` / `session-revoked` |
| `git-review-running` | `closed` / `git-review-blocked` / `revoked` | `step-passed` / `git-review-blocked` / `session-revoked` |

`pending-approval → revoked` 是 `revokeSession`「从任一非终态 → `revoked`」的必要组成；
非法迁移一律 `APPROVAL_LOOP_STATE_INVALID`。终态：`rejected`、`revoked`、`typecheck-failed`、
`test-failed`、`git-review-blocked`、`closed`。任何审批/步骤写入前先 `assertSessionIntegrity(session)`
（即重放校验），防止用篡改过的 session 对象绕过门禁。
`closed` 必须带 `handoff = {mergeAction:'human-only; not performed', reason, reviewDigest, eventCount}`，
绝不声称已合入主分支。

### 3.3 事件形状与结果载荷

- 每事件：`{seq, type, from, to, actor:{kind,id}, reviewDigest, payload, prevEventDigest, eventDigest}`；
  `eventWithoutDigest` 为去掉 `eventDigest` 后的对象，`eventDigest=sha256Hex(canonicalJson(eventWithoutDigest))`。
- `replayEvents(events)`：逐条校验 `seq` 单调连续、`prevEventDigest` 与前一条 `eventDigest` 相链、
  `eventDigest` 可复算、`reviewDigest` 与创世一致、`from === 当前 state`、迁移合法、载荷可规范序列化且无绝对路径；
  链/摘要/载荷篡改抛 `APPROVAL_LOOP_EVENT_CHAIN_INVALID`，非法迁移抛 `APPROVAL_LOOP_STATE_INVALID`。
- 步骤结果 `payload = {step, result}`，其中 `result` **只含** `{ok, summary, evidenceRefs, checks?}`：
  `ok` 由 runner 实际结果 `outcome` 派生（`passed → true`，`failed`/`blocked → false`），
  不接受未运行的通过声明；`checks?` 为结构化数值/布尔/短字符串映射，禁止绝对路径与外部链接。

### 3.4 错误码

`APPROVAL_LOOP_ERROR_CODES` 集中定义：核心
`APPROVAL_LOOP_REQUEST_INVALID`、`APPROVAL_LOOP_REVIEW_INVALID`、`APPROVAL_LOOP_APPROVER_INVALID`、
`APPROVAL_LOOP_AI_APPROVAL_FORBIDDEN`、`APPROVAL_LOOP_SELF_APPROVAL_FORBIDDEN`、
`APPROVAL_LOOP_REVIEW_DIGEST_MISMATCH`、`APPROVAL_LOOP_NOT_APPROVED`、
`APPROVAL_LOOP_STATE_INVALID`、`APPROVAL_LOOP_EVENT_CHAIN_INVALID`、
`APPROVAL_LOOP_EVIDENCE_INVALID`、`APPROVAL_LOOP_STEP_UNAVAILABLE`、
`APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN`、`APPROVAL_LOOP_INTERNAL_ERROR`，以及传输层
`APPROVAL_LOOP_BODY_TOO_LARGE`、`INVALID_REQUEST_BODY`、`METHOD_NOT_ALLOWED`、`NOT_FOUND`。

## 4. HTTP handler（集成者在 `/api/` 会话 token 闸门后挂载）

`createApprovalLoopHandler({runners?, store?})` 返回 `(req,res)=>Promise<boolean>`：
非 `/api/approval-loop` 族路径返回 `false`；`store` 默认为内存 `Map`；
`runners` 为 `{typecheck, 'test-run', 'git-review'}` 注入执行器表，接收
`{sessionId, step, actor, reviewDigest, state}` 并返回 `{ok, summary, evidenceRefs, checks?}`；
缺 runner 返回 400 `APPROVAL_LOOP_STEP_UNAVAILABLE`；runner 异常一律 500
`APPROVAL_LOOP_INTERNAL_ERROR`（不回显内部消息/绝对路径，且已写入的 `step-started` 留痕不回滚为通过）。

| 路由 | 方法 | 行为 |
|---|---|---|
| `/api/approval-loop/contract` | GET | 200 `describeApprovalLoopContract()` |
| `/api/approval-loop/sessions` | POST | body `{review, approvers, producedBy}` → 201 `session` |
| `/api/approval-loop/sessions/:id` | GET | 200 当前 `session` |
| `/api/approval-loop/sessions/:id/events` | GET | 200 `{sessionId, events, digest}` |
| `/api/approval-loop/sessions/:id/approve` | POST | body `{approver, reviewDigest, reason}` → 200 `session` |
| `/api/approval-loop/sessions/:id/reject` | POST | body `{approver, reason}` → 200 `session` |
| `/api/approval-loop/sessions/:id/revoke` | POST | body `{approver, reason}` → 200 `session` |
| `/api/approval-loop/sessions/:id/steps/:step` | POST | body `{actor}`；自动 start→执行注入 runner→finish |
| `/api/approval-loop/auto-merge` | POST | 恒 403 `APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN` |
| 其余族内路径 / 错方法 | * | 404 `NOT_FOUND` / 405 `METHOD_NOT_ALLOWED` |

403 码：`APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN`、`APPROVAL_LOOP_AI_APPROVAL_FORBIDDEN`、
`APPROVAL_LOOP_SELF_APPROVAL_FORBIDDEN`；其余已知客户端码 400；未知异常 500 脱敏。
错误响应仅 `{error: code}`；响应头 `Content-Type: application/json; charset=utf-8`、
`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`；body 上限 1MB。

**端口口径**：文档与测试一律写「默认端口（ATS_PORT）」，禁止硬编码端口字面量；
IT 用 `tests/helpers/free-port.mjs` 的 `freePort()` + `ATS_DATA_DIR` + `ATS_PORT` 隔离，
以 `http.createServer(createApprovalLoopHandler(...))` 测真实 HTTP（本泳道不改 `server/index.mjs`）。

## 5. 测试、负控与证据纪律

- **UT** `tests/ats408-approval.test.mjs`：确定性 session 与创世、合法全链迁移与 `handoff`、
  审批前步骤拒绝、自审与 AI 审批拒绝、reviewDigest 绑定与换审查失效、事件摘要与
  `replayEvents` 防篡改、步骤失败阻断下游、撤销与驳回、`evidenceRefs` 非法路径拒绝、
  autoMerge 恒拒、handler 全路由/错误码/脱敏/body 上限/500 脱敏。
- **IT** `tests/ats408-approval-it.test.mjs`：真实 ATS-405 planner → generator →
  ATS-406 worktree → ATS-407 review → ATS-408 approval 全链；注入真实 runners
  （`node --check` 类型/语法检查、`node --test` 在 `os.tmpdir()` 隔离目录真跑测试、
  只读 `git status`/`git diff` 审计）；断言主仓库 HEAD/文件树逐字节不变、无 commit 产生、
  fetch 计数 0、事件链 replay 一致、所有事件无绝对路径；真实 HTTP 用 `freePort()` +
  `ATS_DATA_DIR` + `ATS_PORT`。
- **注入负控** `tests/ats408-mutation.test.mjs`：在 `os.tmpdir()` 临时副本注入 M1–M12
  缺陷，每项核心断言红/绿成对（未变异树全绿）。Windows `core.autocrlf=true` 检出为 CRLF，
  变异锚点匹配前统一规范化临时副本行尾为 LF：

  | 编号 | 注入缺陷 | 期望 |
  |---|---|---|
  | M1 | self-approval 放行 | 自审通过（红） |
  | M2 | AI 审批放行 | 非 human 审批通过（红） |
  | M3 | reviewDigest 绑定失效 | 错 digest 批准被接受（红） |
  | M4 | 审批前步骤放行 | pending-approval 启动步骤成功（红） |
  | M5 | 事件链断裂未检出 | replay 接受篡改事件（红） |
  | M6 | replay 不覆盖状态 | 篡改目标状态仍放行后续步骤（红） |
  | M7 | typecheck 失败仍进 test-run | 失败态启动下游成功（红） |
  | M8 | test-run 失败仍进 git-review | 失败态启动 git-review 成功（红） |
  | M9 | autoMerge 未恒拒 | 落地入口不抛（红） |
  | M10 | closed 声称已合入 | handoff.mergeAction 非人工独占（红） |
  | M11 | handler 回显绝对路径 | 响应含 canary 绝对路径（红） |
  | M12 | 错误脱敏失效 | 500 响应含内部 canary 消息（红） |

- **探针** `tools/ats408-probes/probe-approval-loop.mjs`：只读实测 ≥6 项，末行 `PROBE pass: N / N`。
- **静态守护** `tools/ats408-probes/no-auto-merge.mjs`：扫描 `server/ai/approval/**` 禁止
  文件写操作、git 写命令、进程 spawn；正控 `POSITIVE_EXIT 0`、`--inject` 负控 `INJECT_EXIT 1` 且退出码 1。

## 6. 证据日志与 WBS 更新器

`docs/evidence/ATS-408/` 五个日志均由真实命令产出，头部写 commit 锚点、`node --version`、
`process.platform`：`01-probe.log`（`PROBE pass: N / N`）、`02-ut.log`（`# pass N`）、
`03-it.log`（`# pass N`）、`04-mutation.log`（`# pass N`）、
`05-static-guard.log`（`POSITIVE_EXIT 0` / `INJECT_EXIT 1`）。

`tools/update_wbs_ats408.py` 仿 `tools/update_wbs_ats407.py`（surgical XML patch，禁 openpyxl 重存），
从上述 5 个已提交日志读取数字（缺日志即拒写）；写 ATS-408 行为 `待审核` / `1` / `0`，
T 列带 `【ATS-408】` 标记并如实写明未验证项；幂等、任意顺序不降级、`--xlsx` 副本自验通过；
**本泳道不在真实 `docs/WBS.xlsx` 上运行**。

## 7. 明确不做（诚实边界）

- 不做泳道 B 视图模型 `ai-approval-loop-view/v1` 与 `ApprovalPanel.tsx`。
- 不改 `server/index.mjs`、前端组件、任何已有测试或工作簿；handler 导出即交付面，
  真实 Bridge 路由接线与接线回归属集成者。
- 不使用真实外部模型服务或网络；未做真实浏览器 ST（属集成者未验证边界）。
