# ATS-219 证据索引（v0.2.0 质量门）

- 分支 `agent/w3/exec-gate`，基线 dev `22d0e80`；设计 commit `cac0b60`，实现 commit `005f23e`。
- 环境：node v22.23.4 / win32 / 零依赖 `node --test`。
- 设计与实测结论：`docs/56-ATS219-QUALITY-GATE.md`（§4 实测补记）；运维文档更新：`docs/12-DEPLOY-OPERATIONS.md`（v0.2.0，§7 质量门）。

## 日志清单

| 文件 | 内容 | 结果 |
| --- | --- | --- |
| 01-full-regression.log | 全量 `npm test`（2763 项） | 2701 过 / 7 败 / 55 跳（不含 ats219 新套件，见 04-06） |
| 02-failure-classification.md | 失败逐项分类 | environment 7（4 CLI 阻断 + 3 负载抖动）/ defect 0 |
| 03-rtm-p0-check.log | RTM P0 三方对账探针 | P0=29；covered 0 / unverified 26 / failed 3；rtmMissing 0；sheet6 缺 NFR-001/005；RESULT: GAPS（exit 1，预期） |
| 04-ut-quality-gate.log | 门禁 UT | 9/9 pass |
| 05-it-rtm.log | RTM IT（真实仓库只读） | 3/3 pass |
| 06-mutation-red-green.log | 变异负控 N1-N3 + N99 | 3 组红/原绿全对 |
| 07-rerun-flaky-and-blocked.log | 抖动项与阻断项单独复跑 | PERF 4/4 绿、discovery 12/12 绿、203 仍 4 红（环境阻断确证） |
| 08-updater-copy-verify.log | WBS 更新器副本自验（幂等/共存/总览派生/拒写机制） | OK |

## 质量门判定（evaluateQualityGate 的输入事实）

- regression：fail=7（environment 7 / defect 0）→ 不豁免；
- rtm：P0=29，covered=0 → 不满足「RTM 无 P0 未覆盖项」；
- operations：docs/12 已更新 v0.2.0（含 §7）。
- **verdict = review-required（人读状态：待审核）**。不得标已完成。

## 诚实边界

1. **RTM covered=0 的成因**：bucket 规则要求需求的**全部**关联 case 有执行凭据；旧编号 ST 用例（ST-001~ST-041）在 docs/evidence 无 ✔ transcript（后续交付改用 ST-ATSxxx 命名），UT/IT 级多数 case 已 covered。这是凭据口径事实，不改判定口径刷绿。
2. **failed=3**（FR-014/NFR-008/NFR-010）来自历史证据 ✖ 行（含变异负控红日志）按「最近一次执行失败」计，如实呈现。
3. **WBS 需求追踪 sheet6 缺 NFR-001、NFR-005**：真实映射缺口，指名登记；sheet6 不在本泳道可改面（WBS 仅经本任务更新器改本人任务行 N/O/P/T），交集成者/评审处置。
4. **真实浏览器项未验证（环境阻断）**：4 项 203 ST 与 55 项跳过均因缺 Playwright CLI/浏览器/adb；复验方法见 docs/12 §7。W2 ATS-107 真浏览器证据仅作背景。
5. **负载抖动不静默刷绿**：01（红）与 07（绿）两份日志都保留。
6. 全量回归运行于实现工作区树（glob 展开早于 ats219 套件落盘），ats219 套件成绩以 04-06 为准。