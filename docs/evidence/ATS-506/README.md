# ATS-506 证据索引（README，W3 治理补写）

> W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`）。
> **全部数字摘自本目录既有日志实测输出，未新增任何测试**。

## 交付物概述

部署式 API 与桌面本地 API 边界分离：独立进程/端点/凭据，入站拒绝本地路径与本地 Token；
控制面 UT 35 项（含覆盖率）、真实双进程 IT 18 项、13 个守卫变异负控、第二轮路径/Token 反例 HTTP 实测。

## commit 锚点（日志头实测，格式规范）

- 全部 8 份：commit `7c6074420f42ba7d92e8c23e828c335591b83226`，date 2026-11-17T15:35:00Z，node v24.19.0。
- 07 号另含 dev 清洁导出对照：`155a46e`（tests/api.test.mjs 18 项 17 过 0 败）。

## 日志索引（8 份）

| 日志 | 命令 | 实测结果 |
|---|---|---|
| `01-control-plane-ut.log` | control-plane UT + 覆盖率 | tests 35 / pass 35 / fail 0 |
| `02-control-plane-it.log` | 本地 Bridge + 控制面真实进程 IT | tests 18 / pass 18 / fail 0 |
| `03-guard-mutations.log` | mutation-tests.mjs（临时副本） | RESULT: OK -- 未变异副本过、**13 个变异全部被各自守卫捕捉** |
| `04-python-tools.log` | test_wbs_common.py + pytest | all checks passed |
| `05-wbs-updater-regression.log` | check-wbs-updaters.sh | RESULT: OK -- 36 个更新器共存、幂等 |
| `06-wbs-state.log` | WBS 行与总览读取 | 输出记录 |
| `07-baseline-regression.log` | npm test / 语法 / 端口审计 / 协议审计 / ADR / 依赖清单 | tests 1899 / pass 1867 / fail 0 / skipped 32；协议审计 OK；依赖清单 OK；**端口审计 RESULT: MISMATCH，exit 1**（见下） |
| `08-round3-review-probe.log` | round3-review-probe.mjs（真实 HTTP） | RESULT: OK -- 反例全拒、应放行值全收 |

## 缺什么证据 / 未验证项（如实，复核必读）

- **07 号内端口审计 MISMATCH（exit 1）在本目录无后续整改日志**：与 ATS-403/10 号同类
  （16 §3.1 端口清单与源码不一致）；复核须核实处置结论，不得以其余 OK 项覆盖。
- 采集环境 node v24.19.0 与当前基线 v22.23.4 不同；未在当前 dev 树复跑。