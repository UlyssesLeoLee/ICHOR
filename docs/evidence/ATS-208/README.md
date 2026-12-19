# ATS-208 证据索引（README，W3 治理补写）

> W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`）。
> **全部数字摘自本目录既有日志实测输出，未新增任何测试**。

## 交付物概述

Run/Test/Attempt 与事件序号统一模型（执行状态机 v2）：重试不覆盖初次尝试、事件按 run+sequence
无缺口复演、与 Playwright 判定语义对齐（test.fail/unexpected/flaky/skipped/项目矩阵）、六轮评审证据。

## commit 锚点（日志头实测）

- 首轮：`981e2c7`（01~14，node v24.19.0）；R1/第三轮：`82340dc`（15、17~20，branch agent/m3/seikoist-169-3111785a4ef3）；
  dev 门禁：`4c8fac5`（21）；round5：`8f2c2c5f9972672af2ffd1c1193e9539d5bafee2`（22）、dev `d67282bbc650598aeaee3f445ab7f3a55304d28c`（23）；
  round6：`8133302f16035cb374fefada0e84aa44d1c2114f`（24）。
- 变异对照的前序交付树：`8c9dd79`（12）、`42f5d29`（13）、`08713a1`（18）。

## 日志索引（24 份）

| 日志 | 内容 | 实测结果 |
|---|---|---|
| `01/02-node-test-execution-model-{ut,it}.log` | UT / IT | 32/32、14/14 全过 |
| `03-node-test-full.log` | 全量（981e2c7） | tests 795 / pass 795 / fail 0 |
| `04/05-probe-*.log` | 重试计数/事件复演探针 | 输出记录 |
| `06/07/08` | ADR 引用 / ATS-301 门禁 / WBS 行 | RESULT: OK / 输出记录 |
| `09-python-gates.log` | pytest | 42 passed / 2 warnings，exit 0 |
| `10-coverage.log` | 覆盖率 | 795 项同 03 |
| `11/14/16-reviewer-probes*.log` | 三轮评审探针 | 0 of 10 disagree；0 failed check(s) |
| `12-mutation-evidence.log` | 新用例在首轮交付树 8c9dd79 | 15 项中 **7 fail（预期红）** |
| `13-mutation-evidence-round2.log` | 第二轮交付树 42f5d29 | 46 项中 **5 fail（预期红）** |
| `15-wdio-skip-probe.log` | 交付树 82340dc vs 修复前树 | 交付树 0 failed；修复前 **4 failed（预期红）** |
| `17-node-test-full-round3.log` | 全量（82340dc） | tests 867 / pass 867 / fail 0 |
| `18-mutation-evidence-round3.log` | R1 用例在修复前树 08713a1 | 33 项中 **2 fail（预期红）** |
| `19/20/21` | 覆盖率 / python+301 门禁（82340dc / dev 4c8fac5） | RESULT: OK |
| `22/23-round5-*.log` | round5 评审（分支/dev 双树） | RESULT: OK；0 of 10 disagree；0 failed |
| `24-round6-review-evidence.log` | round6 评审（8133302） | 校验和 0 mismatch、判定函数与 4ff5c36 逐字节一致等 OK；**但 pw-semantics 探针记 6/10 disagree（exit 1，project-b 侧 status=undefined）**，见下 |

## 缺什么证据 / 未验证项（如实，复核必读）

- **24 号 round6 的 pw-semantics MISMATCH（6/10，exit 1）在本目录无后续整改日志**：项目矩阵 b 侧
  用例 status=undefined。复核必须核实该发现的处置结论（是否已在后续 commit 修复、或属探针口径问题），
  不得仅凭其余 OK 项签「通过」。
- 12/13/15/18 号的 fail 均为前序/修复前树上的**预期红**（变异/可证伪性负控），不是当前缺陷。
- 评审探针依赖真实 Playwright CLI（交付期环境）；采集 node v24.19.0 与当前基线 v22.23.4 不同；未在当前 dev 树复跑。