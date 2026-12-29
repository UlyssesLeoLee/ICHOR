# 79 · ATS-311 从 Trace 步骤跳转原始代码定位

- 契约：`ai-trace-source-locator/v1`
- 核心：`server/engines/trace-locator.mjs`（纯核心，仅 `node:crypto`）
- 探针：`tools/ats311-probes/probe-trace-locator.mjs`
- 证据：`docs/evidence/ATS-311/{01-probe-trace-locator.log,probe-trace-locator.json,ut.log}`

## 1 · 真实 Trace 实测

在真实 Chromium 上使用 `@playwright/test`（`trace: on`）执行夹具，从生成的 zip 提取 `test.trace` JSONL（27 行 / 4 个 before 步骤），按注入的 `allowedRoots` 归一化源码栈帧：

| Trace 步骤 | 归一化源码位置 |
| --- | --- |
| `Set content` | `tests/passing.spec.ts:14:14` |
| `Expect "toHaveText"` | `tests/passing.spec.ts:15:41` |

- `indexSteps` 与 `locateStep` 的 canonicalJson + SHA-256 摘要逐条可复算。
- 重复标题返回 `ambiguous-step` 并要求 `callId` 消歧；无 stack 帧或未命中返回 `source-not-found` 并显式提示「不猜测源码位置」。
- 绝对路径、路径穿越 `..` 与根外文件一律 `TRACE_PATH_OUTSIDE_ROOT`；AI 身份与禁用自动动作恒拒 `TRACE_HUMAN_ONLY_REQUIRED`。
- 实测：真实探针 **7/7 PASS**，纯核心 UT **3/3 PASS**。

## 2 · 诚实边界

- 本项证明从真实 Trace 数据到原始源码位置的确定性映射与防误报；**未验证 UI 点击跳转、IDE 联动与真机 trace 面板交互**，WBS 写「待审核 / 1 / 0」。
