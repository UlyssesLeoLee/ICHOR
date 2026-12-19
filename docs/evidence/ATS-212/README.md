# ATS-212 证据索引（README，W3 治理补写）

> W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`）。
> **全部数字摘自本目录既有日志实测输出，未新增任何测试**。

## 交付物概述

项目级环境档案与安全参数绑定：档案按项目命名空间、只有白名单变量可传递、runner 不继承宿主环境
（环境封口）、迁移后 SQLite 镜像精确、白名单过滤作用于 runner 实际环境而不仅是写入。

## commit 锚点（日志头实测，格式规范）

- 01~10 号：commit `bb70d57`，branch `dev`，node v24.19.0。
- 11 号（基线回归）为 SKIPPED 记录，见下。

## 日志索引（15 份）

| 日志 | 内容 | 实测结果 |
|---|---|---|
| `01-node-test-env-ut.log` | 环境档案 UT | tests 29 / pass 29 / fail 0 |
| `02-node-test-env-sqlite-ut.log` | SQLite UT | tests 11 / pass 11 / fail 0 |
| `03-node-test-env-adapter-it.log` | 适配器 IT | tests 5 / pass 5 / fail 0 |
| `04-node-test-env-api-it.log` | API IT | tests 14 / pass 14 / fail 0 |
| `05-node-test-full.log` | 全量 | tests 1126 / pass 1126 / fail 0 |
| `06-probe-env-seal.log` | runner 子进程实际收到的环境 | 封口实测输出 |
| `06b-ab-listing-env.log` | 列表环境 sealed vs host（5 轮 A/B） | 对照输出 |
| `06c-probe-mirror-after-migration.log` | 迁移重键后镜像 | RESULT: OK -- the mirror is exact after the migration |
| `06d-probe-whitelist-filters-run.log` | 白名单过滤 runner 环境 | RESULT: OK -- the removed name does not reach the runner |
| `07-adr-citations.log` | ADR 引用 | RESULT: OK |
| `08-quality-gates.log` | ATS-301 门禁 | RESULT: OK（三项全过） |
| `09-wbs-row.log` / `09b-wbs-row33-check.log` | WBS 行 / 行 33 终态检查 | 输出记录 / RESULT: OK（终态、数字不变、更新器幂等） |
| `10-python-gates.log` | pytest | 42 passed / 2 warnings，exit 0 |
| `11-baseline-regression.log` | 前置基线全量对照 | **SKIPPED**：ATS212_BASELINE 未指向基线工作树；无回归声明仅依赖当前树 totals（日志原文如实记录） |

## 缺什么证据 / 未验证项（如实）

- **「无回归」声明的基线对照未执行**（11 号 SKIPPED）：复核如要求前后对照，须设 ATS212_BASELINE 复跑。
- 采集环境 node v24.19.0 与当前基线 v22.23.4 不同；未在当前 dev 树复跑。