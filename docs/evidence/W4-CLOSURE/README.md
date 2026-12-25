# W4 收口证据（集成者）

- 基线树：`11d6229`（W4 计划提交）；W4 三泳道合并与接线后的最终树以本目录日志头/提交锚点为准。
- 环境：node v22.23.4 / win32 / 2026-12-19。
- 收口范围：三条泳道合并、Bridge 接线、ADR 引用重定位、门禁、WBS 更新器共存、全量回归与失败分诊。

## 日志清单

| 文件 | 命令 | 结果 |
|---|---|---|
| `01-ats301-gate.log` | `bash tools/ats301-probes/check-ats301-gate.sh` | 三项 PASS；接线新增行后 15 处 ADR 引用按锚点重定位，最终 `RESULT: OK` |
| `02-wbs-updater-coexistence.log` | `bash tools/ats501-probes/check-wbs-updaters.sh` | 63 个更新器共存、幂等、总览派生一致 |
| `03-targeted-regression.log` | W3/W4 接线 + 三泳道定向 `node --test` | 80/80 通过 |
| `04-w4-integration.log` | `node --test tests/w4-integration-routes.test.mjs` | 7/7 真实 Bridge 接线回归 |
| `05b-full-regression-c2.log` | `node --test --test-concurrency=2 tests/*.test.mjs`（WAL 修复前） | 2914 项 / 2831 过 / 28 失败 / 55 跳；含 1 项可复现的 ATS-205 WAL 竞态 |
| `05c-full-regression-c2.log` | 同上（WAL 修复后） | 2914 项 / 2832 过 / 27 失败 / 55 跳；`UT-SQL-031` 已修复 |
| `06-targeted-reruns.log` | 沙箱类失败文件逐个复跑 | ATS-110 变异 10/10、ATS-113 IT 9/9、ATS-113 变异 10/10，合计 29/29 |
| `07-review-targeted.log` | W4-review 定向回归 `node --test --test-concurrency=2`（W3/W4 接线 + ATS-313/406/412 + sqlite） | 144/144 通过 |
| `08-review-full-regression-c2.log` | W4-review 全量回归 `--test-concurrency=2` | 2927 项 / 2861 过 / 11 失败 / 55 跳；`UT-SQL-031` 已绿，11 项均为环境/沙箱 |
| `09-review-targeted-reruns.log` | 失败文件逐个复跑 | ATS-110 变异 10/10、ATS-110 session 9/9、ATS-113 IT 9/9、ATS-113 变异 10/10（38/38 绿）；ATS-203 ST 4 项缺 Playwright CLI 仍环境阻断 |

## 接线与状态裁决

- ATS-406 `createWorktreeHandler` 与 ATS-412 `createEvalSetHandlers` 已由集成者挂入 `server/index.mjs`，位于会话 token 闸门之后。`04` 号日志证明：两条路由族均 401 拒绝无 token 请求；契约/元数据/报告/对账可用；worktree 空 body 结构化 400；外部 POST body 未被提前消费；响应不回绝对路径、不回评估 canary。
- 泳道 README 中「未挂 Bridge」的边界由本次接线回归关闭；其余边界仍如实保留：ATS-313 真浏览器 ST / Next 静态导出 / 屏幕阅读器 / 便携 UI 未验证；ATS-412 真实模型与真实凭据未验证；ATS-406 junction/UNC 未验证。
- WBS：ATS-406 已完成；ATS-313、ATS-412 待审核 100%（边界与复现步骤写在 T 列）。全局 95 行 = 17 已完成 / 44 待审核 / 34 未开始，剩余 198 人日，按 501 人日分母完成率 60.48%。

## 全量回归口径

- 默认并发与 `--test-concurrency=4` 均曾在本机于 ATS-105 相关套件后长时间无输出（单文件复跑 6/6、5/5 通过），按 W3 既有纪律降为 `--test-concurrency=2` 跑完完整测试集；卡住的 `05` 日志与成功日志同时保留。
- `05b` 的 28 项失败中，`UT-SQL-031` 是**真实缺陷**：6 个并发打开者抢 WAL 切换/事务锁时，Windows 上的 `node:sqlite` 把锁竞争报成 `readonly database`。已按 `docs/66` 与 `docs/evidence/WAL-CONCURRENT/` 修复（仅在另一句柄确认当前已是 `wal` 时放行，有界整句柄重试；非 WAL/真只读仍拒绝），`05c` 中该项转绿。其余 27 项全部分类为环境/沙箱：3 项 ATS-107 + 4 项 ATS-203 缺 Playwright CLI/浏览器；20 项 ATS-110/113 变异副本清理触发本机 safe-delete 批量阈值，逐文件复跑 29/29 绿。真实缺陷 0。

## 评审反馈调优轮（W4-review）

- 固定基点 `c5af852` 的 code review 共给出 Standards 10 条、Spec 11 条发现；本轮按设计先行、定向验证、负控红绿成对逐条闭环，四条修复泳道 `agent/w4fix/{ia,worktree,evalset,wal}` 均 `rebase → merge --no-ff` 进 `dev`。
- 专项日志：`01`（最终门禁 OK）、`02`（63 更新器共存 OK）、`07`（W4-review 定向回归 144/144）、`08`（W4-review 全量回归 c2：2927 / 2861 过 / 11 失败 / 55 跳）、`09`（失败文件逐个复跑 38/38 绿；ATS-203 4 项 Playwright CLI 缺失仍环境阻断）。11 项失败中 6 项为 safe-delete 批量阈值、3 项为并发下 Bridge 40s 启动超时、4 项为 Playwright CLI/浏览器缺失，真实缺陷 0。
- 关键修复：ATS-205 `withTransaction()` 补齐 `BEGIN IMMEDIATE` 有界重试与句柄重开、真只读立即拒绝、`ensureWalMode` 取消导出、真错误签名并发红绿负控；ATS-412 摘要公式按完整夹具排序、元数据补 `digest` 与夹具 schema、去掉 `run({fixtures})` 子集入口、探针改名 `probe-evalset-boundary.mjs`；ATS-406 绝对路径与清理顺序前置校验、git 白名单收敛五类；ATS-313 去除 `'f'+i` 过滤反解并钉住 `contextSnapshot`/`switchTabContext` 模型契约；集成侧抽出 `wbs_common` 公共原语、补登 `00-INDEX`、`.quality` 14 个 W4 源文件哈希与缺失登记、日志 provenance 头、`.gitignore` 排除 `.workbuddy/`。
- 诚实边界不变：ATS-313 真浏览器 ST/便携 UI/屏幕阅读器未验证，ATS-412 真实模型与凭据未验证，ATS-406 junction/UNC 未验证；仓库早期非 W4 文件的 `.quality` 历史哈希漂移未在本轮批量重算（仅同步 W4 涉及文件）。
