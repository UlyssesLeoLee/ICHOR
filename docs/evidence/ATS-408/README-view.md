# ATS-408 泳道 B 证据说明（人工审批闭环视图与面板）

- 分支：`agent/w6/approval-ui`；设计基线 `99b9562`；证据锚点 `f1a967a`
  （`test(ATS-408)` 提交，含最终实现与测试）。
- 提交序列：`9c3ae92 design(ATS-408)` → `e6bbb3d feat(ATS-408)` →
  `3a8f4e5 chore(ATS-408)` → `f1a967a test(ATS-408)` → 本证据提交；
  设计先行 commit 严格早于实现 commit，`.quality/docs/**` 与 `.quality/test-design/**`
  双登记且 `Source-SHA256` 与 git blob（LF 规范化）一致。

## 实测数字（均来自真实命令输出）

| 日志 | 命令 | 结果 |
|---|---|---|
| `06-view-ut.log` | `node --test tests/ats408-view.test.mjs` | `# tests 11` / `# pass 11` / `# fail 0` |
| `07-view-mutation.log` | `node --test tests/ats408-view-mutation.test.mjs` | `# tests 10` / `# pass 10` / `# fail 0`（1 项未变异树全绿 + M1–M9 红绿成对） |

负控在 `os.tmpdir()` 临时副本注入缺陷，锚点匹配前统一将临时副本行尾规范化为 LF，
以适配 Windows `core.autocrlf=true` 的 CRLF 检出；真实 worktree 不被修改。

运行环境：`node --version` = `v22.23.4`，`process.platform` = `win32`；日志头已记录
commit 锚点 `f1a967abd2b0f06aa2449ad4540d44eab4f6a876` 与 UTC 时间戳。

## 集成者挂载点

在 `apps/studio/app/page.tsx` 现有页签（如 `evidence` 证据工作台详情区）内：

1. 从 `/api/approval-loop/sessions/:id` 获取 `session`，由会话 token / 登录态构造
   `actor`（人工为 `{kind:'human', id:'<当前用户>'}`）；
2. 渲染 `<ApprovalPanel session={session} actor={actor} onApprove={...} onReject={...}
   onRevoke={...} onRunStep={...} onClose={...} />`；`onApprove` 收
   `{approver, reviewDigest, reason}`，`onReject` / `onRevoke` 收 `{approver, reason}`，
   `onRunStep` 收当前合法步骤名（`view.currentStep`），回调由集成者对接
   `/api/approval-loop/...` 路由；
3. 不新增 NAV_TABS（ATS-313 七目的地不变）；`globals.css` 按需补 `.approval-loop-*` 样式。

## 未验证边界

- 本 worktree 无 `node_modules` / `.next`，未执行 Next 生产构建与真实浏览器 ST；
  集成者需在 `page.tsx` 挂载 `ApprovalPanel` 后补跑真实浏览器验证。
- 屏幕阅读器播报、对比度与窄屏手测未做；UT-408-V10 断言的是 ARIA 语义与源码约束。
- `ai-approval-loop/v1` 服务端实现与真实 Bridge 路由属于泳道 A / 集成者；
  泳道 B 只消费注入的 `session`，不发请求、不写文件、不调用 git。
