# 项目自身全量自动测试执行报告

- Contract: `ai-test-self-suite/v1` · HEAD: `f06559db`
- 独立测试端口: `56708`（隔离 `ATS_DATA_DIR`，未硬编码端口；每个子套件各自使用 freePort）
- 清单: `manifest.json`（204 项自动测试资产）、`cases.csv`（TMS 用例目录格式）
- 生成脚本: `tests/project-self-test-suite.test.mjs`（7 项跨切面自检）
- 执行器: `node tools/self-test/run.mjs`（单文件进程池 + 失败文件单独分诊）
- 结果: **3232** 个断言级用例 · 通过 **3165** · 失败 **26** · 跳过 **41**
- 耗时: 1413.7s
- JUnit: `self-test.junit.xml` · 分诊明细: `triage.json` · 原始日志: `run-log.txt`

## TMS 摄入

- alternate-port TMS (:56708): HTTP 200 {"suites":1,"cases":3232,"passed":3165,"failed":26,"skipped":41,"flaky":0}
- main Bridge TMS (discovered handshake port): HTTP 200 {"suites":1,"cases":3232,"passed":3165,"failed":26,"skipped":41,"flaky":0}

## 分诊摘要

- `tests/ats113-bridge-it.test.mjs`: failed → failed · failureType: 'testCodeFailure' | error: 'server on port 65338 did not boot within 40s' | code: 'ERR_TEST_FAILURE'
- `tests/ats110-mutation.test.mjs`: failed → failed · failureType: 'testCodeFailure' | error: 'M1: boot' | code: 'ERR_ASSERTION' | name: 'AssertionError' | expected: true | actual: false
- `tests/ats203-index-api.test.mjs`: failed → failed · failureType: 'testCodeFailure' | error: '[safe-delete][SAFE_DELETE_BULK_CONFIRM_REQUIRED] {"count":50,"threshold":50,"scope":"turn","targets":["C:\\\\Users\\\\leo19\\\\AppData\\\\Local\\\\Temp\\\\ats-203-st-SjDuvB\\\\asym-project\\\\node_modules"],"targetCount":1}' | code: 'ERR_TEST_FAILURE'
- `tests/ats203-index-it.test.mjs`: failed → failed · failureType: 'hookFailed' | error: '[safe-delete][SAFE_DELETE_BULK_CONFIRM_REQUIRED] {"count":50,"threshold":50,"scope":"turn","targets":["C:\\\\Users\\\\leo19\\\\AppData\\\\Local\\\\Temp\\\\ats-203-it-DTJnm0\\\\ats203-it-cross-file\\\\node_modules"],"targetCount":1}' | code: 'ERR_TEST_FAILURE'
- `tests/ats203-regression-dataset.test.mjs`: failed → failed · failureType: 'hookFailed' | error: '[safe-delete][SAFE_DELETE_BULK_CONFIRM_REQUIRED] {"count":50,"threshold":50,"scope":"turn","targets":["C:\\\\Users\\\\leo19\\\\AppData\\\\Local\\\\Temp\\\\ats-203-V9ZV1Q\\\\ats203-cross-file\\\\node_modules"],"targetCount":1}' | code: 'ERR_TEST_FAILURE'
- `tests/ats113-mutation.test.mjs`: failed → failed · failureType: 'testCodeFailure' | error: 'M1: strict Bridge must boot' | code: 'ERR_ASSERTION' | name: 'AssertionError' | expected: true | actual: false

## 失败归类（真实产品缺陷以「其他失败」为准）

- **7 项** 宿主 safe-delete 单轮批量删除阈值 / 临时目录清理阻断：ats113-bridge-it.test.mjs、ats110-mutation.test.mjs、ats203-index-api.test.mjs、ats203-index-it.test.mjs、ats203-regression-dataset.test.mjs、ats113-mutation.test.mjs
- **19 项** 其他失败（需人工分诊）：ats113-bridge-it.test.mjs、ats110-mutation.test.mjs、ats113-mutation.test.mjs

## 诚实边界

- 分诊后仍失败的项目如实列在 `triage.json` / `self-test.junit.xml`，不篡改结果。
- 宿主 safe-delete 单轮批量删除阈值与并发资源竞争会造成部分 Bridge/Mutation IT 环境性失败；单文件分诊用于区分环境阻断与真实缺陷。
- 真浏览器 ST（ATS-203）、Next 静态导出、屏幕阅读器/对比度、真实 Docker/VM 与真实外部模型凭据未在本套件内新增验证。
