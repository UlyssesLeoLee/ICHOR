# Technical Design: `apps/studio/app/components/approval`

Source: `apps/studio/app/components/approval/view.mjs`, `apps/studio/app/components/approval/ApprovalPanel.tsx`
Source-SHA256: `view.mjs` = `4343914ccaeac87f7c3ac190d461a1b8a57930377925a9bc265448530d9a46af`; `ApprovalPanel.tsx` = `4f151ee143a7d84a7e03fa18b5cc27a2a25fe7fa68bb6c2c2f5df7601401f423`
Design authority: `apps/studio/app/components/approval/README.md`（`docs/68-DEV-WBS-2026-12-W6.md` §2.4/§3）

## Responsibility

ATS-408 泳道 B 的纯 ES module 人工审批闭环视图模型与 React 面板：把 `ai-approval-loop/v1`
的 `session` 投影为状态、人工可读事件时间线、步骤台账、动作白名单、人工审批闭环横幅与
可复算 digest，强制审批权只属于人、AI 不可直接改主分支。

## Public Contract

- `APPROVAL_LOOP_VIEW_CONTRACT_VERSION = 'ai-approval-loop-view/v1'`；纯模块无 React/fs/网络/DOM 依赖。
- `buildApprovalView(session, options?)` -> `{contract, state, reviewDigest, timeline, allowedActions,
  banner, summary, digest, currentStep, allowedSteps}`；时间线按 `seq` 升序只读投影，
  blocked/failed 绝不显示为通过。
- `allowedActions` 仅由 `state` 与 human `actor` 推导，永不包含
  `apply` / `merge` / `commit` / `push` / `auto-adopt`；`banner = {kind:'human-only',
  label:'人工审批闭环：AI 不可直接改主分支', mergePerformed:false}`；`closed` 交接写
  `mergeAction: 'human-only; not performed'`。
- `selectEvent(view, seq)` 只接受 `timeline[].seq` 精确匹配，其余抛
  `code:'APPROVAL_LOOP_VIEW_SEQ_INVALID'`；不解析或拼接路径。
- `digest = sha256(canonicalJson(viewWithoutDigest))`（键排序、无 undefined、数组原序，纯 JS SHA-256）。
- `ApprovalPanel({session, actor, onApprove?, onReject?, onRevoke?, onRunStep?, onClose?})`
  只读渲染，不渲染采纳/应用/合并/提交控件，不请求、不写文件。

## Dependencies

- Upstream: `ai-approval-loop/v1` `session`（由集成者从 `/api/approval-loop/sessions/:id` 注入）。
- Downstream: `apps/studio/app/page.tsx`（集成者挂载，不新增 NAV_TABS）、
  `tests/ats408-view.test.mjs`、`tests/ats408-view-mutation.test.mjs`。

## Change Notes

设计先行登记（ATS-408 泳道 B）。实现后补齐 `Source-SHA256`。
