# ATS-209 证据索引（README，W3 治理补写）

> W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`）。
> **全部数字摘自本目录既有日志实测输出，未新增任何测试**。
> 注：本目录 `dev-tip/` 子目录已有原负责人的 README 与复跑日志；本顶层 README 是治理补写的复核总入口。

## 交付物概述

Evidence Manifest、SHA-256、去重/保留策略：清单带所属运行与整组摘要、内容寻址去重、
到期清理只删证据不删 Run 元数据；UT/IT/CLI 三层测试与两轮评审探针。

## commit 锚点（日志头实测，格式规范）

- 顶层 11 份日志：commit `7b2a5302d81171df96791ee228ae9b0fd584629d`。
- `dev-tip/` 12 份日志：dev tip `513524289384fd83f2957f3777c65c4bca653950`（独立克隆复跑，非任务树自证）。

## 日志索引（顶层 12 份 + dev-tip 12 份）

| 日志 | 内容 | 实测结果 |
|---|---|---|
| `01-node-test-evidence-ut.log` | UT | tests 55 / pass 55 / fail 0 |
| `02-node-test-evidence-it.log` | IT | tests 11 / pass 11 / fail 0 |
| `02b-node-test-evidence-cli.log` | CLI | tests 21 / pass 21 / fail 0 |
| `03-probe-evidence.log` | 清单/保留策略探针 | RESULT: OK -- 0 failure(s) |
| `04-port-audit.log` | 端口审计 | RESULT: OK |
| `05-adr-citations.log` | ADR 引用 | RESULT: OK |
| `06-python-gates.log` | pytest | 42 passed / 2 warnings，exit 0 |
| `07-node-test-full.log` | 全量 | tests 1138 / pass 1127 / fail 0 / skipped 11 |
| `08-coverage.log` | 模块覆盖率（87 项） | tests 87 / pass 87 / fail 0，含覆盖表 |
| `09/10-review-probe*.log` | 两轮评审探针 | 各 RESULT: OK -- 0 defect(s) |
| `11-wbs-row.log` | WBS 行 | 输出记录 |
| `dev-tip/*`（含 README） | dev tip 5135242 独立克隆复跑 | UT 55/55、IT 11/11、CLI 21/21、全量 1152 项 1141 过 0 败、探针/评审 0 defect |

## 缺什么证据 / 未验证项（如实）

- 顶层与 dev-tip 的全量数字（1138 vs 1152）属不同树，复核不得混用。
- 未在当前 dev 树（e92e024 之后）复跑；dev-tip 复跑锚点为 5135242，现势性由复核按需复跑确认。