# ATS-408 泳道 B：人工审批闭环视图模型与 React 面板设计（`ai-approval-loop-view/v1`）

- 泳道：B（W6 波次1），分支 `agent/w6/approval-ui`，worktree `F:/ICHOR-wt/w6-approval-ui`
- 基线：`99b9562`（`docs/68-DEV-WBS-2026-12-W6.md` §2.4、§3 锁定契约）
- 权威契约：`docs/68-DEV-WBS-2026-12-W6.md` §2（`ai-approval-loop/v1` 与 `ai-approval-loop-view/v1`）
- 独占文件面：`apps/studio/app/components/approval/**`、`tests/ats408-view.test.mjs`、
  `tests/ats408-view-mutation.test.mjs`、`docs/evidence/ATS-408/06-view-ut.log`、
  `07-view-mutation.log`、`README-view.md`、`.quality/docs/apps/studio/app/components/approval/**`、
  `.quality/test-design/apps/studio/app/components/approval/**`

## 1. 目标与硬边界

把泳道 A 产出的 `ai-approval-loop/v1` `session` 投影为**人工审批闭环视图**：
状态、审查摘要、按 `seq` 升序的事件时间线、步骤台账与人工审批表单，使验收标准
「未经审批无法入主工作区；审批后所有步骤留下事件」与约束「AI 不可直接改主分支」
在无浏览器环境下也可由纯 JS 模型与组件源码断言验证。

硬边界：

- 视图层只读：不改 `session` / `session.events` 中的任何对象，不写文件、不发 HTTP 请求、
  不调用 git；`session` 与 `actor` 由集成者注入。
- **审批权只属于人**：`allowedActions` 仅由当前 `state` 与 `actor.kind === 'human'` 推导；
  缺省 actor 或非 human（provider / planner / generator / runner / AI）恒得空动作表。
- **无任何自动落地动作**：`allowedActions` 永不包含 `apply` / `merge` / `commit` / `push` /
  `auto-adopt`；`banner.mergePerformed` 恒为 `false`；`closed` 的 `handoff.mergeAction`
  如实写 `'human-only; not performed'`。组件不渲染任何采纳/应用/合并/提交按钮或回调。
- **不覆盖 ATS-111 四态词表**：外层使用 `data-approval-state` 而非 `data-state`，
  不出现「暂无内容 / 加载失败 / 已取消 / 加载中」标签；样式类统一 `.approval-loop-*`。
- `view.mjs` 是纯 ES module：无 React、无 `node:fs`、无网络、无 DOM，可被 Node 直接 `import`；
  SHA-256 用内置纯 JS 实现，客户端打包无需 Node 内建模块。
- 不新增 NAV_TABS，不修改 `page.tsx` / `globals.css` / `server/**` / `tools/**` / 共享文档。

## 2. 纯视图模型 `view.mjs`

导出：

- `APPROVAL_LOOP_VIEW_CONTRACT_VERSION = 'ai-approval-loop-view/v1'`
- `HUMAN_ONLY_MERGE_ACTION = 'human-only; not performed'`
- `buildApprovalView(session, options?)`
- `selectEvent(view, seq)`
- `canonicalJson(value)`、`sha256Hex(bytes)`（digest 复算口径）

### 2.1 `buildApprovalView(session, options?)`

`options` 可为 `{ actor }`（亦兼容直接传 actor 对象），actor 形如 `{kind:'human', id:'...'}`；
缺省或非 `kind==='human'` 视为非 human。返回冻结视图：

`{ contract, state, reviewDigest, timeline, allowedActions, banner, summary, digest, currentStep, allowedSteps }`

- `contract`：恒为 `APPROVAL_LOOP_VIEW_CONTRACT_VERSION`。
- `state`：`session.state`；`reviewDigest`：`session.reviewDigest`（兼容 `session.review.digest`）。
- `timeline`：`session.events` 的只读投影，按 `seq` 升序（同 `seq` 保持稳定原序），逐条冻结为
  `{seq, type, label, actor, from, to, eventDigest}`；`actor` 投影为 `{kind, id}`。
  不改原事件对象。事件类型标签为中文可读词：

  | 事件类型 / 状态线索 | 中文标签 |
  |---|---|
  | `session-created` / 创世事件 | `会话创建` |
  | `approval-granted` | `人工批准` |
  | `step-started` + `typecheck` / `test-run` / `git-review` | `类型检查开始` / `测试运行开始` / `Git 审核开始` |
  | `step-passed` / `git-review-passed` | `类型检查通过` / `测试运行通过` / `Git 审核通过` |
  | `step-failed` | `类型检查失败` / `测试运行失败` / `Git 审核失败` |
  | `git-review-blocked` | `Git 审核阻断` |
  | `rejected` / `session-rejected` / `approval-rejected` | `驳回` |
  | `revoked` / `session-revoked` / `approval-revoked` | `撤销` |

  失败/阻断判定优先于通过判定：`type` 或 `to` 含 `failed` / `blocked` 时标签绝不出现「通过」。
- `allowedActions`：仅由 `state` + human actor 推导，且经禁止动作集过滤：
  - 非 human：`[]`；
  - `pending-approval` + human：`approve` / `reject` / `revoke`；
  - 非终态 + human：`revoke`；审批后步骤态再含 `run-step`；
  - `currentStep` / `allowedSteps` 给出 `run-step` 唯一合法步骤名（最多 1 项）：
    `approved → typecheck`、`typecheck-passed → test-run`、`test-passed → git-review`；
    运行态限定为其当前步骤；终态为 `null` / `[]`。
- `banner`：冻结为
  `{kind:'human-only', label:'人工审批闭环：AI 不可直接改主分支', mergePerformed:false}`。
- `summary`：`{state, eventCount, reviewDigest, approvalActor?, handoff?, mergeAction?}`；
  `approvalActor` 取 `approval-granted` 事件的 `actor.id`（无则取 `session.approver`）；
  `state === 'closed'` 时 `handoff.mergeAction` 与 `summary.mergeAction` 恒为
  `'human-only; not performed'`，绝不声称已合入主分支。
- `digest`：`sha256Hex(canonicalJson(viewWithoutDigest))`，键字典序、剔除 `undefined`、
  数组原序、UTF-8 编码后纯 JS SHA-256；覆盖全部内容（状态、时间线、动作、横幅、摘要、
  当前步骤）。测试用独立 `node:crypto` 复算校验。

### 2.2 `selectEvent(view, seq)`

只接受 `typeof seq === 'number' && Number.isInteger(seq)` 且**精确等于** `view.timeline[].seq`
的值，命中时返回该冻结时间线条目的同一引用；字符串、小数、负数、0、越界、不存在、
`null` / 非数字一律抛 `Error`，带 `code:'APPROVAL_LOOP_VIEW_SEQ_INVALID'`。
不解析、规范化或拼接任何文件系统路径。

## 3. React 组件 `ApprovalPanel.tsx`

- `'use client'`；仅相对 import `./view.mjs` 与 `react`、`lucide-react`
  （`apps/studio/package.json` 已声明 `lucide-react ^0.468.0`）。
- Props：`{ session, actor, onApprove?, onReject?, onRevoke?, onRunStep?, onClose? }`。
  `onApprove` 回调参数为 `{approver, reviewDigest, reason}`；`onReject` / `onRevoke` 为
  `{approver, reason}`；`onRunStep` 为当前合法步骤名字符串（来自 `view.currentStep`）；
  `onClose` 仅关闭面板，不是落地动作。**组件不发请求、不写文件、不调用 git。**
- 渲染：
  - 外层 `role="region" aria-label="人工审批闭环"`、`data-approval-loop-contract`、`data-approval-state`；
  - 人工审批闭环横幅（`role="status"`、`data-merge-performed="false"`，文案取 `view.banner.label`）；
  - 状态 / 事件数 / reviewDigest / 审批人 / `closed` 交接摘要；
  - 语义 `<table>` 事件时间线（seq / 类型 / 中文标签 / 操作者 / 状态迁移 / 事件摘要），
    点击行内按钮调用 `selectEvent(view, seq)` 显示事件详情（`eventDigest` 等）；
  - 语义 `<table>` 步骤台账（typecheck / test-run / git-review 最近一次事件与状态，
    未执行显示「尚未执行」，不借用 ATS-111 四态标签）；
  - 人工审批表单：审批人（显示 `actor.id`）、理由、reviewDigest 确认；
    **批准控件仅在 human 且 `allowedActions` 含 `approve` 时启用**，并要求理由非空、
    reviewDigest 确认与 `view.reviewDigest` 完全一致；驳回 / 撤销 / 运行步骤分别按
    `allowedActions` 启用，运行步骤按钮仅传 `view.currentStep`。
- 样式类统一 `.approval-loop-*`；不渲染任何采纳/应用/合并/提交控件或回调。

### 3.1 集成者挂载点（不在本泳道文件面）

集成者在 `apps/studio/app/page.tsx` 现有页签（如 `evidence` 证据工作台详情区）中：
1. 从 `/api/approval-loop/sessions/:id` 获取 `session` 并以 state 持有，
   同时从会话 token / 登录态构造 `actor`（人工为 `{kind:'human', id:'<当前用户>'}`）；
2. 渲染
   `<ApprovalPanel session={session} actor={actor} onApprove={...} onReject={...} onRevoke={...} onRunStep={...} onClose={...} />`，
   回调由集成者对接 `/api/approval-loop/...` 路由；
3. **不新增 NAV_TABS**，保持 ATS-313 七目的地契约；`globals.css` 按需补 `.approval-loop-*` 样式。

## 4. 测试与负控矩阵

| 编号 | 断言 | 文件 |
|---|---|---|
| UT-408-V01 | 契约版本、纯 ES module 无 React/fs/网络/DOM 依赖 | `tests/ats408-view.test.mjs` |
| UT-408-V02 | 时间线按 `seq` 升序只读投影、字段精确、原对象与视图冻结 | 同上 |
| UT-408-V03 | 中文事件标签、失败/阻断绝不显示为通过 | 同上 |
| UT-408-V04 | human / AI / 缺省 actor 动作白名单差异、永无自动落地动作 | 同上 |
| UT-408-V05 | `run-step` 仅在当前合法步骤、终态无动作 | 同上 |
| UT-408-V06 | banner 恒为 `human-only` 且 `mergePerformed:false` | 同上 |
| UT-408-V07 | summary 计数/审批人/`closed` handoff 如实不声称合入 | 同上 |
| UT-408-V08 | digest 独立 `node:crypto` 复算、键序无关、内容敏感 | 同上 |
| UT-408-V09 | `selectEvent` 精确匹配与字符串/越界/不存在结构化拒绝 | 同上 |
| UT-408-V10 | 组件源码静态断言：模型导入、ARIA/表单、无采纳合并提交控件、无请求写文件 | 同上 |
| UT-408-V11 | 空/最小 session 稳定性与 digest 确定性 | 同上 |

负控 `tests/ats408-view-mutation.test.mjs` 在 `os.tmpdir()` 临时副本注入缺陷，每项要求
**指定编号**断言变红，未变异树全绿；Windows `core.autocrlf=true` 检出 CRLF，变异前统一
规范化临时副本行尾为 LF：

| id | 注入缺陷 | 期望变红 |
|---|---|---|
| M1 | 时间线漏掉最后一条事件 | UT-408-V02 |
| M2 | 失败/阻断事件标签改为「通过」 | UT-408-V03 |
| M3 | 动作白名单放入 `merge` | UT-408-V04 |
| M4 | 移除 human 闸门使 AI 可批准 | UT-408-V04 |
| M5 | banner 改为可合并（`mergePerformed:true`） | UT-408-V06 |
| M6 | `closed` 的 `mergeAction` 声称已合入 | UT-408-V07 |
| M7 | digest 只覆盖 banner、不覆盖内容 | UT-408-V08 |
| M8 | `selectEvent` 丢弃事件引用（恒返回 null） | UT-408-V09 |
| M9 | 组件新增合并按钮 | UT-408-V10 |

证据日志：`docs/evidence/ATS-408/06-view-ut.log`、`07-view-mutation.log`，头部写 commit 锚点、
`node --version`、`process.platform`，内容为真实 `node --test` 输出。

## 5. 诚实边界

- 本泳道无 `node_modules` / `.next`，不执行 Next 构建与真实浏览器 ST；组件与 React 19 / Next 16
  的风格兼容性仅做源码静态断言与模型 UT，**真浏览器 ST、屏幕阅读器实测由集成者负责**。
- 静态源码扫描不能替代运行时 DOM 渲染；`view.mjs` 的模型语义已由 UT 与负控覆盖。
- `ai-approval-loop/v1` 服务端实现与真实 Bridge 路由属于泳道 A / 集成者；泳道 B 只消费注入的 `session`。
