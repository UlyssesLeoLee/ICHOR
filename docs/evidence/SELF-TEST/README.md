# 项目自身全量自动测试执行报告

- Contract: `ai-test-self-suite/v1` · HEAD: `627e82a4`
- 独立测试端口: `55693`（隔离 `ATS_DATA_DIR`，未硬编码端口；每个子套件各自使用 freePort）
- 清单: `manifest.json`（204 项自动测试资产）、`cases.csv`（TMS 用例目录格式）
- 生成脚本: `tests/project-self-test-suite.test.mjs`（7 项跨切面自检）
- 执行器: `node tools/self-test/run.mjs`（单文件进程池 + 失败文件单独分诊）
- 结果: **3231** 个断言级用例 · 通过 **3145** · 失败 **31** · 跳过 **55**
- 耗时: 1182.8s
- JUnit: `self-test.junit.xml` · 分诊明细: `triage.json` · 原始日志: `run-log.txt`

## TMS 摄入

- alternate-port TMS (:55693): HTTP 200 {"suites":1,"cases":3231,"passed":3145,"failed":31,"skipped":55,"flaky":0}
- main Bridge TMS (discovered handshake port): HTTP 200 {"suites":1,"cases":3231,"passed":3145,"failed":31,"skipped":55,"flaky":0}

## 分诊摘要

- `tests/project-self-test-suite.test.mjs`: failed → failed · failureType: 'testCodeFailure' | error: 'Command failed: bash tools/ats301-probes/check-ats301-gate.sh' | code: 'ERR_TEST_FAILURE'
- `tests/ats110-session.test.mjs`: failed → failed · failureType: 'testCodeFailure' | error: |- | Expected values to be strictly equal: | code: 'ERR_ASSERTION' | name: 'AssertionError'
- `tests/ats203-regression-dataset.test.mjs`: failed → failed · failureType: 'testCodeFailure' | error: |- | Expected values to be strictly equal: | code: 'ERR_ASSERTION' | name: 'AssertionError' | expected: 'PLAYWRIGHT_LIST_FAILED' | actual: 'PLAYWRIGHT_NOT_INSTALLED'
- `tests/ats113-bridge-it.test.mjs`: failed → failed · failureType: 'testCodeFailure' | error: 'server on port 61745 did not boot within 40s' | code: 'ERR_TEST_FAILURE'
- `tests/ats110-mutation.test.mjs`: failed → failed · failureType: 'testCodeFailure' | error: 'M1: boot' | code: 'ERR_ASSERTION' | name: 'AssertionError' | expected: true | actual: false
- `src-tauri/tests/bridge_lifecycle.rs`: failed → passed · environment contention / host safe-delete threshold; isolated rerun green
- `tests/ats113-mutation.test.mjs`: failed → failed · failureType: 'testCodeFailure' | error: 'M1: strict Bridge must boot' | code: 'ERR_ASSERTION' | name: 'AssertionError' | expected: true | actual: false
- `gate-ats301`: failed → failed · ver/index.mjs:138, .ats110-scratch/mut113-Sh7vGH/M3/apps/studio/public/fallback.html:24, .ats110-scratch/mut113-Sh7vGH/M3/server/index.mjs:138
listed but not found at runtime : (none)
count claimed in 16 §3.1        : 6
actual runtime occurrence count : 36
count matches source            : false
doc

## 失败归类（真实产品缺陷以「其他失败」为准）

- **24 项** 其他失败（需人工分诊）：project-self-test-suite.test.mjs、ats110-session.test.mjs、ats203-regression-dataset.test.mjs、ats113-bridge-it.test.mjs、ats110-mutation.test.mjs、ats113-mutation.test.mjs、gate-ats301
- **5 项** 宿主 safe-delete 单轮批量删除阈值 / 临时目录清理阻断：ats110-session.test.mjs、ats113-bridge-it.test.mjs、ats110-mutation.test.mjs、ats113-mutation.test.mjs
- **2 项** 本机缺 Playwright CLI（工具链阻断）：ats203-regression-dataset.test.mjs

## 诚实边界

- 分诊后仍失败的项目如实列在 `triage.json` / `self-test.junit.xml`，不篡改结果。
- 宿主 safe-delete 单轮批量删除阈值与并发资源竞争会造成部分 Bridge/Mutation IT 环境性失败；单文件分诊用于区分环境阻断与真实缺陷。
- 真浏览器 ST（ATS-203）、Next 静态导出、屏幕阅读器/对比度、真实 Docker/VM 与真实外部模型凭据未在本套件内新增验证。
