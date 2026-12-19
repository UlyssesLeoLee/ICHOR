# ATS-207 证据索引（README，W3 治理补写）

> W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`）。
> **全部数字摘自本目录既有日志实测输出，未新增任何测试**。

## 交付物概述

单实例控制、锁竞争及 WAL 恢复：6 进程同瞬间抢锁红绿对照（修复前 6 winner→修复后 1 winner）、
实例锁 UT/IT、ST 18 项、崩溃恢复与 state.json 落盘同步。

## commit 锚点（日志头实测，格式规范）

- `01-race-red-green.log` 头：collected 2026-11-06T10:00:30Z，HEAD `c7c3d2f946e414e37de5ac3e0eb137943c3a48fb`，
  node v24.19.0；红对照基线 `72a77da`。其余日志头为 command 行格式，锚点以 01 号为准。

## 日志索引（9 份）

| 日志 | 命令 | 实测结果 |
|---|---|---|
| `01-race-red-green.log` | race-probe.mjs（6 进程） | 基线 72a77da：winners=6（**预期红**）；修复后：winners=1（绿） |
| `02-ut-instance-lock.log` | node --test tests/instance-lock.test.mjs | tests 24 / pass 24 / fail 0 |
| `03-it-instance-lock.log` | node --test tests/instance-lock-it.test.mjs | tests 10 / pass 10 / fail 0 |
| `04-st-ats207.log` | st-ats207.mjs（真实 CLI） | RESULT: 18/18 |
| `05-node-test-full.log` | 全量（--test-concurrency=2 + 覆盖率） | tests 748 / pass 748 / fail 0 |
| `06-python-tests.log` | test_wbs_common.py + pytest | all checks passed |
| `07-coverage.log` | coverage-of.mjs（lcov 摘取） | 覆盖率输出记录 |
| `08-audits.log` | ADR 引用 + 端口审计 + ATS-301 门禁 | 全部 RESULT: OK |
| `09-wbs-row.log` | WBS 行读取 | 输出记录 |

## 缺什么证据 / 未验证项（如实）

- 04 号 ST 依赖交付期 `D:/ICHOR/examples/sample-playwright/node_modules`（当前环境不可达，
  同 `BASELINE-FAILURES.md` #1~#4 环境缺失）；未在当前 dev 树复跑。
- 采集环境 node v24.19.0 与当前基线 node v22.23.4 不同。
- 01 号 winners=6 是修复前基线的预期红（负控），不是当前缺陷。