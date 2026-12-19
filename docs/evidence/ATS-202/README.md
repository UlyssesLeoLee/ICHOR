# ATS-202 证据索引（README，W3 治理补写）

> W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`）。
> **全部数字摘自本目录既有日志实测输出，未新增任何测试**。

## 交付物概述

使用 `playwright test --list` 的权威发现：报告形状 ground truth、发现 UT/IT/API/异步 UT、
未可信仓库回退静态索引、R2 竞态/作用域/异步/升级探针与 R3 遗留/异步门禁探针。

## commit 锚点

- 日志头为「command/output」格式，**未写 commit 行**；09/12~15 号命令路径显示采集树为 `D:/ICHOR`
  （交付期工作树），复核须向原负责人确认具体 commit 或复跑取新锚点。

## 日志索引（20 份）

| 日志 | 命令 | 实测结果 |
|---|---|---|
| `01-list-ground-truth.log` | list-ground-truth.mjs | RESULT: OK |
| `02-discovery-ut.log` | node --test tests/discovery.test.mjs | tests 30 / pass 30 / fail 0 |
| `03-discovery-it.log` | node --test tests/discovery-it.test.mjs | tests 19 / pass 19 / fail 0 |
| `04-discovery-api.log` | node --test tests/discovery-api.test.mjs | tests 12 / pass 12 / fail 0 |
| `05-node-test-full.log` | node --test（全量文件清单） | tests 796 / pass 796 / fail 0 |
| `06-line-coverage.log` | 同上 + 覆盖率 | 796 项同上，含覆盖表 |
| `07-wbs-updater.log` | WBS 更新器 | exit code 0 |
| `08-wbs-common-regression.log` | test_wbs_common.py | all checks passed |
| `09-review-round1-probe.log` / `09b-…-http-probe.log` | 首轮评审探针（真实 CLI） | 输出记录 / exit code 0 |
| `10-port-audit.log` | scenario-d-port-audit.mjs | RESULT: OK |
| `11-adr-citations.log` | check_adr_citations.py | RESULT: OK |
| `12-r2-race.log` / `13-r2-scope.log` / `14-r2-async.log` | R2 探针 | 各 exit code 0 |
| `15-r2-upgrade.log` | r2-upgrade.mjs | **exit code 1 为预期**：escaped-quote 用例静态 UID 预期变更一次（N4 发现，docs/23 §4.5.1），2/3 存活；日志 note 明示 |
| `16-discovery-async-ut.log` | node --test tests/discovery-async.test.mjs | tests 15 / pass 15 / fail 0 |
| `17-r3-legacy.log` / `18-r3-gate-async.log` | R3 探针 | 各 exit code 0 |
| `19-discovery-api-ut.log` | node --test tests/discovery-api.test.mjs | tests 12 / pass 12 / fail 0 |

## 缺什么证据 / 未验证项（如实）

- 日志头无 commit/日期/node 版本行；采集树路径为交付期 `D:/ICHOR`。
- 09/12~15/18 号依赖 `D:/ICHOR/examples/sample-playwright/node_modules`（当前环境不可达，
  同 `BASELINE-FAILURES.md` #1~#4 环境缺失）；未在当前 dev 树复跑。
- 15 号 exit 1 是**设计内预期结果**（升级语义反例），复核勿误判为缺陷。