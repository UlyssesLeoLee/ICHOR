# ATS-501 证据索引（README，W3 治理补写）

> W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`）。
> **全部数字摘自本目录既有日志实测输出，未新增任何测试**。

## 交付物概述

远程 Runner 边界、威胁模型与协议冻结（验证方式为「审查」）：远程协议契约自洽审计
（拒绝码表/威胁表/WBS 行/需求徽章/ADR 登记一致）、审计变异负控、基线回归。

## commit 锚点（日志头实测，格式规范）

- 全部 5 份：commit `8a4f03678f4a8c58258774d665d5f951b6671043`，date 2026-11-05T09:27:10Z，node v24.19.0。

## 日志索引（5 份）

| 日志 | 命令 | 实测结果 |
|---|---|---|
| `01-protocol-contract-audit.log` | audit-remote-protocol.mjs | checks passed 108/108，RESULT: OK（契约自洽且与 WBS/徽章/ADR 一致） |
| `02-mutation-tests.log` | mutation-tests.mjs（负夹具） | RESULT: OK -- every mutation turned the audit red（审计非空洞） |
| `03-wbs-updater-regression.log` | check-wbs-updaters.sh | RESULT: OK -- 6 个更新器共存、幂等 |
| `04-wbs-state.log` | show-wbs-row.py | 行状态输出记录 |
| `05-baseline-regression.log` | npm test + node --check + 端口审计 | tests 165 / pass 165 / fail 0；语法 OK；端口审计 RESULT: OK |

## 缺什么证据 / 未验证项（如实）

- 本任务验证方式为**审查**（协议/威胁模型文档），无实现与真机实测；复核以 docs/19 协议与
  ADR-015~023（DESIGNED）为准，本目录日志证明的是**文档契约自洽**而非远程执行可用。
- 采集环境 node v24.19.0 与当前基线 v22.23.4 不同；未在当前 dev 树复跑。