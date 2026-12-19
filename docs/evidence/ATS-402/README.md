# ATS-402 证据索引（README，W3 治理补写）

> W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`）。
> **全部数字摘自本目录既有日志实测输出，未新增任何测试**。

## 交付物概述

AI API Key 存储、数据外传知情授权：密钥入系统凭据库且磁盘只留引用；外传先展示范围并取得知情授权，
放行与拒绝都进审计；越界（../、junction、绝对路径、混合）外传拒绝；并发 put 不丢引用不留孤儿密钥。

## commit 锚点（日志头实测，格式规范）

- 主采集：`773eddd5bea25642aa742e7660b2540a51f61ca8`，node v24.19.0。
- UI e2e 与 next build：`d2a2f589d194631b198e6e2f7728a1c5e3f9168c`（04e/11）。

## 日志索引（20 份日志 + ui 子目录）

| 日志 | 命令/内容 | 实测结果 |
|---|---|---|
| `01-security-ut.log` | tests/security.test.mjs | tests 41 / pass 41 / fail 0 |
| `01b-credentials-ut.log` | security-credentials | tests 20 / pass 20 / fail 0 |
| `01c-gate-audit-ut.log` | security-gate | tests 15 / pass 15 / fail 0 |
| `01d-security-coverage.log` | server/security/** 覆盖率（每文件 >90% 行） | tests 76 / pass 76 / fail 0，含覆盖表 |
| `02-security-api-it.log` | security-api（无真实凭据库） | tests 32 / pass 28 / fail 0 / **skipped 4**（真实库用例跳过） |
| `03-security-api-it-real-store.log` | ATS402_REAL_CREDENTIAL_STORE=1 | tests 32 / pass 32 / fail 0（补齐 02 的 4 项） |
| `04-security-boundary-probe.log` | 边界探针 | PASS: 密钥不落盘 + 无知情授权的外传全拒 |
| `04b-review-r1-http.log` | R1 HTTP 反例（真实凭据库） | RESULT: OK (13 checks)（H1~H8 等逐项 OK） |
| `04c-review-r1-inproc.log` | R1 进程内并发反例 | RESULT: OK (3 checks) |
| `04d-review-r1-race-http.log` | R1 HTTP 并发 put | OK：201×3，index=3 osStore=3 orphaned=0 |
| `04e-ui-e2e.log` | UI e2e（d2a2f58） | RESULT: OK (18/18 checks passed) |
| `05-full-test-suite.log` | npm test | tests 1433 / pass 1418 / fail 0 / skipped 15 |
| `06-wbs-updater-regression.log` | 更新器共存 | RESULT: OK -- 25 个更新器共存、幂等 |
| `07-adr-citation-check.log` / `08-port-audit.log` | ADR / 端口 | 各 RESULT: OK |
| `09-agent-boundary-probe.log` | Agent 权限边界 | PASS |
| `10-ats501-protocol-audit.log` | 远程协议审计 | 108/108，RESULT: OK |
| `11-next-build.log` / `12-tsc.log` | 构建 / 类型检查（d2a2f58 / 773eddd） | 各 exit 0 |
| `13-wbs-ats402-row.log` | WBS 行检查 | RESULT: OK（待审核 / 100% / 0 remaining + note） |

## 缺什么证据 / 未验证项（如实）

- 02 号的 4 项 skip 由 03 号真实凭据库复跑补齐；复核须两份对照读。
- 真实凭据库用例依赖 Windows Credential Manager（采集机可用）；当前环境未复跑。
- 采集环境 node v24.19.0 与当前基线 v22.23.4 不同。