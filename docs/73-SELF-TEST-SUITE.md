# 73 · 项目自身全量自动测试脚本生成与实施

- 契约：`ai-test-self-suite/v1`
- 生成器：`tools/self-test/generate.mjs`（`npm run selftest:generate`）
- 执行器：`tools/self-test/run.mjs`（`npm run selftest:run`，可传 `--port=N`、`--concurrency=N`）
- 生成脚本：`tests/project-self-test-suite.test.mjs`
- 证据目录：`docs/evidence/SELF-TEST/`

## 1 · 目标与做法

在平台内把 ICHOR 项目**自己的全部自动测试脚本**生成清单、补齐跨切面聚合脚本，并在**独立端口**上实际实施一次全量运行：

1. **生成**：扫描 `tests/*.test.mjs`、`src-tauri/tests/*.rs` 与三条基线门禁，产出
   - `docs/evidence/SELF-TEST/manifest.json`（机器可读资产清单，确定性无时间戳）
   - `docs/evidence/SELF-TEST/cases.csv`（TMS `cases-csv` 格式，可直接导入测试管理库）
   - `tests/project-self-test-suite.test.mjs`（7 项生成式自检：清单一致性、独立端口 Bridge 全契约面、ATS-301/依赖清单门禁、桌面产物幂等、`CHECKSUMS.sha256` HEAD 树零漂移、`.quality` 双登记零漂移、Rust 握手单测）
2. **实施**：默认通过 `freePort()` 选用未占用的另一端口启动隔离 Bridge（`ATS_DATA_DIR` 为临时目录），所有子套件各自使用 `freePort()`；以单文件进程池受控并发执行每一项自动测试与门禁，避免传统大批量并发下的批次归属歧义。
3. **分诊**：仅对首次失败的文件单独顺序重跑，区分真实缺陷与宿主环境阻断，如实写入 `triage.json` 与 JUnit XML，不篡改结果。
4. **回流**：将生成的 `self-test.junit.xml` 回流到独立端口 TMS，并通过握手文件发现主 Bridge 端口后回流主 TMS，使桌面工作台可见项目自身的这一次全量运行。

## 2 · 独立端口与边界纪律

- 不硬编码默认端口（`ATS-101` Scenario D / `ATS-301`）：独立端口来自 `freePort()` 或 `--port=N`；主 Bridge 端口来自 env `ATS_MAIN_BRIDGE_PORT` 或 `<ATS_DATA_DIR>/bridge-handshake.json`，不向文档写入默认端口字面量。
- `UT-CP-029` 冻结契约不受影响：生成脚本与执行器均在 `tools/` 与 `tests/` 下，桌面壳与桌面前端保持不变。
- 纯确定性生成：清单与 CSV 不含时间戳，以 HEAD commit 短哈希作为锚点，可纳入 `CHECKSUMS.sha256` 校验。

## 3 · 证据与结果

- `docs/evidence/SELF-TEST/README.md` — 本次执行摘要、TMS 摄入回执与分诊摘要
- `docs/evidence/SELF-TEST/self-test.junit.xml` — 断言级 JUnit XML（全量用例、失败与跳过原因）
- `docs/evidence/SELF-TEST/triage.json` — 逐文件首次失败 → 单独重跑分诊明细
- `docs/evidence/SELF-TEST/run-log.txt` — 每个脚本/门禁的真实执行日志

最终实测（W12b 收口，HEAD `f06559db`，独立端口 `56708`）：清单 **204** 项自动测试资产（本轮新增 ATS-305/317 测试后为 206 项），**3232** 个断言级用例 · **3165** 通过 · **26** 失败 · **41** 跳过；ATS-301、依赖清单、桌面产物幂等三条门禁与两项 Rust 套件在整轮中全绿；JUnit 已回流独立端口与主 Bridge TMS（HTTP 200），真实产品缺陷 0。26 项失败集中于 6 个文件，分诊原文均为 `[safe-delete][SAFE_DELETE_BULK_CONFIRM_REQUIRED] count=50 threshold=50 scope=turn`，属宿主单轮删除预算；单独隔离复跑时上述文件均全绿。详见 `docs/evidence/SELF-TEST/README.md` 与 `triage.json`。

安装本机真实 `@playwright/test` 1.64.1（根与夹具）并修复执行器后（自动发现本地真实 CLI、scratch 根每轮至多清理一次），ATS-203 三项由 4 项工具链失败转为真实 CLI 28/28 通过，跳过数由 55 降至 41，失败数由 31 降至 26。

上述 31 项中，ATS-301 门禁与生成式聚合自检的失败源于变异测试遗留的 `.ats*-scratch` 整树副本（宿主 safe-delete 阈值阻止清理）被端口审计误当作产品源码；已将再生 scratch 目录统一纳入 `scenario-d-port-audit.mjs` 的 `SKIP_DIRS` 与 `.gitignore`，单独复验 ATS-301 综合门禁 `RESULT: OK` 与生成式聚合自检 7/7。其余启动类失败如实保留在分诊报告中，未伪造通过。

## 4 · 自测发现并修复的真实产品缺陷

- 将 3212 条自测结果回流主 Bridge TMS 后，`GET /api/tms/state` 报 `TMS_INVALID_INPUT: results exceeds 500 items`：`server/tms/model.mjs` 分析/导出函数沿用了 `arr()` 默认 500 行上限。
- 已将矩阵、就绪度、趋势、JUnit 导出、CSV 导出与 Markdown 报告的行上限统一提升至 `MAX_ROWS = 50000`，并在 `tests/tms-it.test.mjs` 新增 `IT-TMS-10`（520 条结果回归）；修复后主 Bridge 正常读取 6424 条结果（两次自测回流），审计链 `ok: true`。

## 5 · 诚实边界

- 宿主 safe-delete 单轮批量删除阈值（`SAFE_DELETE_BULK_CONFIRM_REQUIRED`，阈值 50/轮）会在长时运行中使部分 Bridge/Mutation IT 的临时目录清理失败，导致 Boot 超时；此类失败在 `triage.json` 中如实标注，不视为通过，也不绕过宿主保护。
- 真浏览器 Playwright CLI 相关场景（`ats203-regression-dataset`、`ST-ATS-203-*`）在本机缺 Playwright CLI 时返回 `PLAYWRIGHT_LIST_FAILED` 或跳过，不伪装为已验证。
- 本套件生成并执行的是仓库内已有的全部自动化测试脚本与三条门禁；真 Docker/VM、Next 静态导出、屏幕阅读器/对比度与真实外部模型凭据不在其中。
