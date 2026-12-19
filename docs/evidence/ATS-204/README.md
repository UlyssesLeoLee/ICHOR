# ATS-204 证据索引（README，W3 治理补写）

> W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`）。
> **全部数字摘自本目录既有日志实测输出，未新增任何测试**。

## 交付物概述

文件/标题变化时 UID 重识别与歧义提示：改名/改标题后 UID 保持与别名记录、动态用例锚点、
歧义不误关联、渲染循环重排不换 UID；含两轮评审 e2e 与「任务前树必须红」反例。

## commit 锚点（日志实测）

- `00-tree.log`：采集树顶 `ebd1b34`（Merge dev into agent/m3/seikoist-166）。
- `12-counterexample.log`：任务前基线树 `9a559c6f2eaf6232cfad403237c5ce0322e8825f`。

## 日志索引（18 份）

| 日志 | 命令 | 实测结果 |
|---|---|---|
| `00-tree.log` | git log/status | 采集树锚点 ebd1b34 |
| `01-identity-ut.log` | node --test tests/identity.test.mjs | tests 41 / pass 41 / fail 0 |
| `02-uid-discovery-ut.log` | uid/uid-regressions/uid-lexer/discovery/discovery-regressions | tests 116 / pass 116 / fail 0 |
| `03-execution-model-ut.log` | execution-model ut+it | tests 47 / pass 47 / fail 0 |
| `04-node-test-full.log` | 全量文件清单 | tests 1130 / pass 1119 / fail 0 / skipped 11 |
| `05-probe-gaps.log` / `06-probe-anchor.log` / `07-probe-matrix.log` / `08-cli-facts.log` | 缺口/锚点/矩阵/CLI 事实探针 | 输出记录（逐场景 OK） |
| `09-adr-citations.log` | check_adr_citations.py | RESULT: OK |
| `10-port-audit.log` | scenario-d-port-audit.mjs | RESULT: OK |
| `11-wbs-row.log` | WBS 行 | exit code 0 |
| `12-counterexample.log` | 任务前树 9a559c6 反例 | identity 41 项中 **7 fail（预期红）**，证明测试有判别力 |
| `13-review-r1-anchor.log` | r1-anchor.mjs | P1/P1b/P2a/P2b/P2c/P1m 等逐项 OK |
| `14-review-r1-e2e.log` / `16-review-r2-e2e.log` | 两轮评审 e2e（真实 CLI） | 输出记录 |
| `15-coverage.log` | 覆盖率 | exit code 0 |
| `17-counterexample-r2.log` | 第二轮反例 | identity 41 项中 **3 fail（预期红）** |

## 缺什么证据 / 未验证项（如实）

- 除 00/12 号外多数日志头无 commit 行，以 00-tree.log 的 `ebd1b34` 为采集树锚点。
- 14/16 号 e2e 依赖交付期外部 node_modules 路径（`D:/hermes-multica/...`，当前不可达）；未在当前 dev 树复跑。
- 12/17 号的 fail 是**任务前树上的预期红**（反例），不是当前缺陷。