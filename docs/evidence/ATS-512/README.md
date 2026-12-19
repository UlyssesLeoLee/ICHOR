# ATS-512 证据索引（README，W3 治理补写）

> W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`）。
> **全部数字摘自本目录既有日志实测输出，未新增任何测试**。

## 交付物概述

插件 Manifest/权限清单/Runner SDK（契约层）：宿主持有的权威提案记录、权限边界探针、
双树基线回归（无失败可归因）、11 个评审反例不再复现。**插件宿主未实现**（契约层交付）。

## commit 锚点（日志头实测，格式规范）

- 全部 11 份：commit `a227c8e7296f5cfbd7f60c630be58270cdf814ff`，node v24.19.0。

## 日志索引（11 份）

| 日志 | 命令 | 实测结果 |
|---|---|---|
| `01-plugin-ut.log` | tests/plugins.test.mjs | tests 87 / pass 87 / fail 0 |
| `02-plugin-api-it.log` | tests/plugins-api.test.mjs | tests 17 / pass 17 / fail 0 |
| `03-plugin-boundary-probe.log` | probe-plugin-boundary.mjs | 输出记录 |
| `04-full-test-suite.log` | npm test | tests 1349 / pass 1345 / fail 0 / skipped 4 |
| `05-wbs-updater-regression.log` | check-wbs-updaters.sh | RESULT: OK -- 24 个更新器共存、幂等 |
| `06-ats501-protocol-audit.log` | audit-remote-protocol.mjs | 108/108，RESULT: OK |
| `07-adr-citation-check.log` | check_adr_citations.py | RESULT: OK |
| `08-port-audit.log` | scenario-d-port-audit.mjs | RESULT: OK |
| `09-baseline-regression.log` | prove-baseline-regression.sh（双树） | RESULT: OK -- 两树全绿，无失败可归因（含 17 过 1 skip / 18 过两组） |
| `10-plugin-coverage.log` | plugins UT + server/plugins/** 覆盖率 | 87/87，含覆盖表 |
| `11-review-counterexamples.log` | check-review-counterexamples.mjs | 0 counterexample(s) still reproduce, 11 no longer reproduce，exit 0 |

## 缺什么证据 / 未验证项（如实）

- **插件宿主未实现**：本目录证据证明的是契约/权限清单/SDK 层，不是插件端到端运行；复核按契约层口径。
- 采集环境 node v24.19.0 与当前基线 v22.23.4 不同；未在当前 dev 树复跑。