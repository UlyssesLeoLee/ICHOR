# ATS-206 证据索引（README，W3 治理补写）

> W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`）。
> **全部数字摘自本目录既有日志实测输出，未新增任何测试**。

## 交付物概述

JSON state 安全导入迁移、备份与回滚：迁移缺陷红绿对照（修复前丢映射→修复后双映射存活）、
迁移 UT 与 ATS-201 回归、CLI plan/apply/verify/rollback 往返、恢复拒绝分支与陈旧锁反例。

## commit 锚点（日志头实测）

- 修复后主采集：commit `6c0e420`，branch `dev`，node v24.19.0（02~13 号）。
- 修复前缺陷复现：base commit `3a9d1e302556bd4bdca34764e575a6a33b3c1d2a`（01 号）。

## 日志索引（13 份）

| 日志 | 内容 | 实测结果 |
|---|---|---|
| `01-defect-repro.log` | 修复前缺陷探针（base 3a9d1e3） | VERDICT: DATA LOSS（**预期红**，缺陷复现） |
| `02-defect-fixed.log` | 修复后同一探针 | VERDICT: both maps survive the migration（绿） |
| `03-migrate-state-ut.log` | ATS-206 UT | tests 92 / pass 92 / fail 0 |
| `04-migrate-regressions.log` | ATS-201 迁移回归 | tests 31 / pass 31 / fail 0 |
| `05-node-test-full.log` | 全量 | tests 915 / pass 915 / fail 0 |
| `06-cli-roundtrip.log` | CLI plan/apply/verify/rollback | 往返输出记录 |
| `07-coverage.log` | ATS-206 模块覆盖率 | 915 项同 05，含覆盖表 |
| `08-wbs-row.log` | WBS 行 | 输出记录 |
| `09-wbs-updaters.log` | 更新器共存 | RESULT: OK -- 19 个更新器共存、幂等 |
| `10-python-gates.log` | tools/ pytest | 42 passed / 2 warnings，exit 0 |
| `11-recovery-refusal-probe.log` | CE7 迁移↔回滚循环反例 | 输出记录 |
| `12-stale-lock-probe.log` | R4-1 EBUSY 拒绝分支/陈旧锁 | 输出记录 |
| `13-adr-citations.log` | ADR 引用检查 | RESULT: OK |

## 缺什么证据 / 未验证项（如实）

- 01 号的 DATA LOSS 是**修复前基线上的预期红**，不是当前缺陷。
- 采集环境 node v24.19.0 与当前基线 node v22.23.4 不同；未在当前 dev 树复跑。