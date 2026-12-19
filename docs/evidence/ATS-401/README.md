# ATS-401 证据索引（README，W3 治理补写）

> W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`）。
> **全部数字摘自本目录既有日志实测输出，未新增任何测试**。

## 交付物概述

AgentAdapter/ModelProvider 抽象及权限边界：Agent 契约 v1 只产 diff、无写/提交/应用权限；
diff 白名单与 `git apply` 双向一致；WBS 更新器 XML 转义；四轮评审反例回归。

## commit 锚点

- 日志头有 date（2026-11-05）/node v24.19.0，**未写 commit 行**；复核须向原负责人确认采集树或复跑取新锚点。

## 日志索引（10 份）

| 日志 | 内容 | 实测结果 |
|---|---|---|
| `01-node-test.log` | npm test | tests 329 / pass 329 / fail 0 |
| `02-agent-boundary.log` | 权限边界探针 | PASS: the agent contract cannot write, commit, or apply a proposal |
| `03-port-audit.log` | 端口审计 | RESULT: OK |
| `04-coverage.log` | 全量覆盖率 | 329/329，含覆盖表 |
| `05-review-regressions.log` | 首轮评审回归 | PASS: every 1st-review-round regression is closed |
| `06-review-regressions-r2.log` | 第二轮 | PASS: every 2nd-review-round regression is closed |
| `07-git-apply-parity.log` | 白名单 vs git apply | PASS: the contract whitelist and git apply agree |
| `08-git-apply-bidirectional.log` | 双向一致（24 输入语料） | PASS: 24 inputs / 7 accepted，双向一致 |
| `09-wbs-xml-escape.log` | XML 转义（<,>,&） | PASS: round-trips，updater exit 0 |
| `10-review-regressions-r4.log` | 第四轮反例 | PASS: every round-4 counterexample is rejected, real git diff still accepted |

## 缺什么证据 / 未验证项（如实）

- 日志头无 commit 锚点；第三轮评审日志未见（05/06/10 为第 1/2/4 轮），是否存在 R3 须向原负责人核实。
- 采集环境 node v24.19.0 与当前基线 v22.23.4 不同；未在当前 dev 树复跑。