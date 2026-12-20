# W3 收口证据（集成者）

- 基线树：`9b403c3`（W3 13 条泳道全部合并后的 `dev` tip）。
- 环境：node v22.23.4 / win32 / 2026-12-19。
- 收口范围：门禁、WBS 更新器共存、全量回归、失败分诊与逐文件复跑。

## 日志清单

| 文件 | 命令 | 结果 |
|---|---|---|
| `01-ats301-gate.log` | `bash tools/ats301-probes/check-ats301-gate.sh` | 三项 PASS，最终 `RESULT: OK` |
| `02-wbs-updater-coexistence.log` | `bash tools/ats501-probes/check-wbs-updaters.sh` | 60 个更新器共存、幂等、总览派生一致 |
| `03-full-regression-c4.log` | `node --test --test-concurrency=4 tests/*.test.mjs` | 2846 项 / 2753 过 / 38 失败 / 55 跳过 |
| `04-targeted-reruns.log` | 失败文件逐个 `node --test` | 5 个文件全绿（50 项），确认非缺陷 |

## 全量回归的口径与诚实边界

- 原定 `npm test`（`node --test tests/*.test.mjs`，默认并发）在本机卡在 ATS-105 Bridge IT 的 `after` 清理，30 分钟无输出；单独复跑 `tests/ats105-bridge-it.test.mjs` 6/6 通过（约 30 秒）。按既有「负载抖动」纪律，收口改用受控并发 4 重跑完整测试集。
- 38 项失败全部分类为环境/沙箱/负载，真实缺陷 0：
  - 3 项 ATS-107 + 4 项 ATS-203：缺 Playwright CLI/浏览器可执行文件（错误含 `npx playwright install` 提示）；
  - 10 项 ATS-113 Bridge IT + 7 项 ATS-110 变异 + 3 项 ATS-113 变异：变异副本清理触发本机 safe-delete 批量阈值，连带 Bridge 启动超时；清理未跟踪 scratch 目录后门禁恢复 OK；
  - 10 项移动端 IT：同一轮并发下的 Bridge 启动失败（`server did not boot` / `fetch failed`）；
  - 1 项 ATS-217 热索引性能：并发下 p95/max 超预算，单文件复跑 4/4 通过。
- 逐文件复跑结果：ATS-110 变异 10/10、ATS-113 IT 9/9、ATS-113 变异 10/10、移动端 IT 17/17、ATS-217 索引性能 4/4，合计 50/50 通过。
- 未刷绿、未改断言、未翻转任何任务状态；失败原始日志与复跑日志同时保留。

## 工作簿与文档

- 权威工作簿：`docs/WBS.xlsx`，95 行 = 16 已完成 / 42 待审核（均 100%）/ 37 未开始；剩余 213 人日，按 501 人日分母完成率 57.49%。
- W3 17 项开发任务交付完毕：10 项已完成、7 项因真浏览器/RTM 环境阻断为待审核 100%，未冒充通过。
- `docs/45`–`docs/61` 已登记 `docs/00-INDEX.md`。
