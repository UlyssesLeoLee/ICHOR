# ATS-219 全量回归失败逐项分类（01-full-regression.log，2763 项：2701 过 / 7 败 / 55 跳）

分类口径：`environment`=环境阻断或机器负载（含复跑证实的抖动）；`defect`=产品缺陷。环境阻断**不豁免**门禁判定。

environment: 7
defect: 0

| # | 失败项 | 分类 | 依据 | 单独复跑（07 号日志） |
| --- | --- | --- | --- | --- |
| 1 | ST-ATS-203-002（tests/ats203-regression-dataset.test.mjs） | environment | 期望 PLAYWRIGHT_LIST_FAILED，实际 PLAYWRIGHT_NOT_INSTALLED——本机缺 Playwright CLI | 仍红（环境阻断确证） |
| 2 | ST-ATS-203-004 | environment | 同上 | 仍红 |
| 3 | ST-ATS-203-006 | environment | 同上 | 仍红 |
| 4 | ST-ATS-203-007 | environment | 同上 | 仍红 |
| 5 | ST-ATS217-PERF-COLD（tests/ats217-index-perf.test.mjs） | environment（负载抖动） | cold 3632ms > 3000ms 预算；全量并发负载下超预算 | 绿（4/4） |
| 6 | ST-ATS217-PERF-HOT | environment（负载抖动） | hot max 5881ms > 3000ms；samples 见 01 日志 | 绿 |
| 7 | IT-ATS202-API-009（tests/discovery-api.test.mjs） | environment（负载抖动） | fetch failed（5.7s），与本机 PowerShell 锁校验探针在高负载下阻塞事件循环的已知语义一致（docs/55 §1.4） | 绿（12/12） |

55 项跳过均为环境阻断（examples/sample-playwright、sample-wdio 无 node_modules；无 adb/Android 设备等），逐项原因在 01 日志的 `# SKIP` 后缀中，如实计数，不计入通过。

处置：4 项 CLI 阻断与全部跳过项的复验方法见 docs/12 §7（目标项目安装 Playwright CLI 与浏览器后复跑）；3 项抖动两份日志都保留（01 红 + 07 绿），不静默刷绿。无 defect 项，无他泳道缺陷需登记。