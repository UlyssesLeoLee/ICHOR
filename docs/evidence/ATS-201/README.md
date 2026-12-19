# ATS-201 证据索引（README，W3 治理补写）

> W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`）。
> **全部数字摘自本目录既有日志实测输出，未新增任何测试**。

## 交付物概述

Project/TestDefinition/Run/Attempt 稳定 UID 规范：UID 词法/生成/回归测试、迁移序号碰撞处置、
真实 Playwright 的 Attempt 绑定与 flaky 状态契约、UID 端到端探针、API 面与两轮评审反例回归。

## commit 锚点

- 日志头为「command/output」格式，**未写 commit 行**；`16-api-surface.log` 内实测输出记录
  branch `agent/m3/seikoist-162-fc995df3961a`、commit `89d8cbd`，可作采集树锚点。

## 日志索引（14 份，编号 08~21）

| 日志 | 命令 | 实测结果 |
|---|---|---|
| `08-node-test-full.log` | node --test（17 个测试文件） | tests 406 / pass 395 / fail 0 / skipped 11 |
| `09-line-coverage.log` | 同上 + --experimental-test-coverage | 406 项同上，含行覆盖表 |
| `10-review-regressions.log` | `node tools/ats201-probes/review-regressions.mjs` | RESULT: OK（首轮评审反例全部按要求行为） |
| `11-real-playwright-contract.log` | attempt-binding-real-pw.mjs | RESULT: ALL CHECKS PASSED |
| `12-real-playwright-flaky-status.log` | flaky-attempt-status-real-pw.mjs | RESULT: ALL CHECKS PASSED |
| `13-uid-e2e.log` | uid-e2e.mjs | RESULT: ALL CHECKS PASSED |
| `14-migration-seq-collision.log` | migration-seq-collision.mjs | RESULT: ALL CHECKS PASSED |
| `15-migration-evidence.log` | migration-evidence.mjs | RESULT: ALL CHECKS PASSED |
| `16-api-surface.log` | api-surface.mjs | API 面实测输出（含 branch/commit 记录） |
| `17-port-audit.log` | scenario-d-port-audit.mjs | RESULT: OK |
| `18-wbs-updater.log` | WBS 更新器执行 | 输出记录 |
| `19-wbs-updaters-coexist.log` | check-wbs-updaters | RESULT: OK -- 10 个更新器共存、幂等 |
| `20-wbs-common-regression.log` | `python tools/test_wbs_common.py` | all checks passed |
| `21-review-round2-regressions.log` | review-round2-regressions.mjs | RESULT: OK（第二轮反例全部按要求行为） |

## 缺什么证据 / 未验证项（如实）

- 日志头无 commit/日期/node 版本行（仅 16 号输出内含 `89d8cbd`）；复核须确认采集树或复跑取新锚点。
- 目录编号从 08 起（01~07 不在本目录），早期步骤证据是否另存须向原负责人核实。
- 11/12 号真实 Playwright 探针依赖 `examples/sample-playwright/node_modules`（当前环境不存在，
  参见 `docs/evidence/BASELINE-FAILURES.md` #1~#4 的环境缺失）；未在当前 dev 树复跑。