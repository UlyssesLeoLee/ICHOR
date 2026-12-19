# ATS-601 证据索引（README，W3 治理补写）

> W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`）。
> **全部数字摘自本目录既有日志实测输出，未新增任何测试**。

## 交付物概述

移动端执行目标抽象与设备/模拟器会话模型（契约层）：三类目标、会话状态机、能力协商与拒绝规则
（显式拒绝、绝不静默降级）；**无真实设备实测**（环境声明如实记录 emulator/xcrun 等不可用）。

## commit 锚点（日志实测）

- `10-environment-declaration.log`：tree `e906ae08450fa594ff04e52b788c8dcdef95b3c4`，date 2026-11-06。
- `12-round3-evidence.log`：commit `e906ae08450fa594ff04e52b788c8dcdef95b3c4`，branch dev，node v24.19.0；
  红对照前置树 `3bac3bd`。01~09/11 号头只有 date（2026-11-06T20:44:11Z）。

## 日志索引（12 份）

| 日志 | 内容 | 实测结果 |
|---|---|---|
| `01-node-test-mobile-contract.log` | 契约 UT | tests 99 / pass 99 / fail 0 |
| `02-probe-mobile-contract.log` | 硬规则并排探针 | RESULT: 0 failed -- 显式拒绝、不静默降级 |
| `03-coverage-mobile.log` | 行/分支覆盖率 | 99/99，含覆盖表 |
| `04-node-test-full.log` | 全量 | tests 938 / pass 938 / fail 0 |
| `05-quality-gates-ats301.log` | ATS-301 门禁 | RESULT: OK（三项全过） |
| `06-wbs-updaters.log` | 更新器共存 | RESULT: OK -- 19 个更新器共存、幂等 |
| `07-remote-protocol-audit.log` | 远程协议审计 | 108/108，RESULT: OK |
| `08-python-gates.log` | pytest | 42 passed / 2 warnings |
| `09-wbs-row.log` | WBS 行与总览 | 输出记录 |
| `10-environment-declaration.log` | 环境声明 | adb 在；emulator/sdkmanager/avdmanager/xcrun/idevice_id 不可用（**记录事实，不作通过声明**） |
| `11-review-probe.log` | review-r1.mjs | RESULT: 0 failed（required+control；A* 为 advisory） |
| `12-round3-evidence.log` | R6 复核（dev e906ae0） | 新 UT 在前置树 3bac3bd **4 fail（预期红）**、交付树 99/99 绿；探针 0 failed |

## 缺什么证据 / 未验证项（如实）

- **无真实设备/模拟器实测**：本任务为契约层；真机冒烟属 ATS-603（Android）。复核按契约口径，
  不得把契约测试读作移动端执行 PASS。
- 01~09/11 号日志头无 commit 行，采集树以 10/12 号 `e906ae0` 为锚点。
- 采集环境 node v24.19.0 与当前基线 v22.23.4 不同；未在当前 dev 树复跑。