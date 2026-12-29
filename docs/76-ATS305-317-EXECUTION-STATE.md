# 76 · ATS-305 / ATS-317 执行状态机与适配器故障注入

- 契约：`ai-execution-state/v1`、`ai-adapter-fault-injection/v1`
- 证据：`docs/evidence/ATS-305/ut.log`、`docs/evidence/ATS-317/ut.log`
- 核心：`server/engines/state-machine.mjs`（纯核心，仅 `node:crypto`）
- 测试：`tests/ats305-state-machine.test.mjs`、`tests/ats317-fault-injection.test.mjs`

## 1 · ATS-305 重试、失败分类与取消状态机

- 四种独立触发语义：`initial`、`playwright-retry`、`wdio-retry`、`manual-rerun`；按引擎交叉拒绝（WDIO 不得记 Playwright 重试）；省略 `trigger` 时按 `engine + retry` 自动推导。
- 确定性失败分类 `classifyFailure`：`none` / `assertion` / `timeout` / `infrastructure` / `flaky` / `unknown`，只依据结构化错误文本与 status/retry，不引入模型或概率判定。
- 合法迁移表 `TRANSITIONS`：`queued/running/passed/failed/cancelled/interrupted`；无 attempt 或存在未解决 `failed`/`blocked` attempt 时 `to: 'passed'` 恒拒；`cancelled`/`interrupted` 后禁止继续摄入 attempt；`manual-rerun` 递增 `cycle` 并保留历史 attempt。
- 人工署名：所有写迁移要求具名人类 `actor`，AI 身份与 `autoCommit`/`autoMerge`/`autoRelease`/`release`/`bypass`/`forcePass` 恒拒（`STATE_HUMAN_ONLY_REQUIRED`）。
- 可复算摘要：`canonicalJson` + SHA-256 覆盖 run 与 `projectAttempts` 投影；transition 时间戳由 `recordedAt#seq` 确定性派生。
- 实测：纯核心 UT **4/4**。

## 2 · ATS-317 Runner 适配器故障注入

| 注入故障 | 断言结果 |
| --- | --- |
| timeout 错误 | 分类为 `timeout`，`to: 'passed'` 被 `STATE_UNRESOLVED_FAILURE` 拒绝 |
| 重复 attempt 事件 | 按确定性 `attempt.id` 去重，不重复计数 |
| 12 次 retry storm | 触发归属 1 initial + 11 playwright-retry，flakyCases=1，摘要完整，retry>100 拒绝 |
| 附件绝对路径 | `ENGINE_INVALID_INPUT` 拒绝，合法证据的 `engineNative` 保留 |
| 运行中取消 | 状态 `cancelled`，后续 attempt 摄入 `STATE_TERMINAL`，历史保留 |

- 实测：故障注入 UT **5/5**。

## 3 · 诚实边界

- 两项均为纯核心/契约与故障注入层；未在真 WDIO Tauri Service、真机窗口 IPC 或真实 Runner 崩溃/网络中断进程上实测，WBS 均写「待审核 / 1 / 0」。
