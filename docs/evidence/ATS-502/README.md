# ATS-502 证据索引（README，W3 治理补写）

> W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`）。
> **全部数字摘自本目录既有日志实测输出，未新增任何测试**。

## 交付物概述

Job 队列、租约、心跳、幂等键和重试（远程调度内核）：契约审计 46 项、审计变异负控、
队列 UT 45 项 / 调度器 IT 31 项、首轮评审 13 个反例（被拒树 vs 交付树双跑）、租约 fencing 与 running 态回收。

## commit 锚点（日志头实测，格式规范）

- 全部日志：commit `b40a70b76c4ec584c1928293e16aa8be98225e65`，date 2026-11-09T06:15:46Z，node v24.19.0。
- 02b 反例对照的被拒树：`8130e35`。

## 日志索引（9 份）

| 日志 | 命令 | 实测结果 |
|---|---|---|
| `01-scheduling-contract-audit.log` | audit-scheduling-core.mjs | 46/46 checks passed，RESULT: OK |
| `02-mutation-tests.log` | mutation-tests.mjs | RESULT: OK（变异使审计变红） |
| `02b-review-probes.log` | review-probes.mjs（双树） | **0/13 probes show a defect**，exit 0（P1-P8/H1-H5） |
| `03-queue-unit-tests.log` | node --test tests/queue.test.mjs | tests 45 / pass 45 / fail 0 |
| `04-scheduler-integration-tests.log` | node --test tests/scheduler.test.mjs | tests 31 / pass 31 / fail 0 |
| `05-wbs-updater-regression.log` | check-wbs-updaters.sh | RESULT: OK -- 25 个更新器共存、幂等 |
| `06-wbs-state.log` | show-wbs-row.py | 行状态输出记录 |
| `06b-adr-citations.log` | check_adr_citations.py | RESULT: OK |
| `07-baseline-regression.log` | npm test + node --check ×2 + 端口审计 | tests 1425 / pass 1410 / fail 0 / skipped 15；语法 OK；端口审计 OK |

## 缺什么证据 / 未验证项（如实）

- 调度内核为本地实现与测试；**无真实远程 Runner 联调**（远程执行面协议 DESIGNED，见 ATS-501）。
- 采集环境 node v24.19.0 与当前基线 v22.23.4 不同；未在当前 dev 树复跑。