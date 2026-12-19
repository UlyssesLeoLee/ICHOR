# ATS-301 证据索引（README，W3 治理补写）

> W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`）。
> **全部数字摘自本目录既有日志实测输出，未新增任何测试**。

## 交付物概述

RunnerAdapter/ReporterAdapter 契约及能力协商：真实 Playwright/WDIO ground truth、stop() 与 409 reason
变异负控、ATS-301 门禁（WBS helper + ADR 引用 + 端口审计）、清洁克隆 npm test、LF 检出校验和、
本地门禁与 CI workflow 命令等价性（D1/D2/D3，含 dev tip 复跑）。

## commit 锚点（日志头实测）

- 00~11 号：date 2026-11-05，node v24.19.0，**未写 commit 行**。
- D1/D2/D3：`a1b2453108f62e26d9d7759f6a9f1ea2db5246a2`（12~14）；dev tip：`59c92124e437b726a0919aaf343d8fe66ba59c1f`（15~17）。

## 日志索引（18 份）

| 日志 | 内容 | 实测结果 |
|---|---|---|
| `00-npm-test-full.log` | npm test | tests 189 / pass 189 / fail 0 |
| `01/02-*-ground-truth.log` | 真实 Playwright / WDIO 事实探针 | 输出记录 |
| `03-adr-citations.log` | ADR 引用 | RESULT: OK |
| `04-stop-noop-mutation.log` | 标题为 stop() no-op 变异 | IT 套件 tests 15 / pass 15 / fail 0（**日志仅含全绿套件输出，未见变异注入变红的原始输出**，见下） |
| `05-http-409-reason-mutation.log` | 标题为 409 reason 变异 | IT 套件 15/15（同上） |
| `06-wbs-updaters-gate.log` | 更新器共存 | RESULT: OK -- 6 个更新器共存、幂等 |
| `07-ats301-gate.log` | ATS-301 门禁 | RESULT: OK（三项全过） |
| `08-wbs-xml-escaping.log` | WBS XML 转义检查 | 输出记录 |
| `09-filterbyfile-c1.log` | C1 位置过滤回归 | 输出记录 |
| `10-port-audit.log` | 端口审计 | RESULT: OK |
| `11-wbs-ats301-note.log` | WBS 行 note | 输出记录 |
| `12/15-*-clean-clone-npm-test.log` | 清洁克隆 npm test（两树） | 各 tests 397 / pass 386 / fail 0 / skipped 11 |
| `13/16-*-verify-checksums.log` | LF 检出校验和 | 各 RESULT: OK |
| `14/17-*-workflow-gate-parity.log` | 本地门禁 vs CI 等价 | 各 RESULT: OK |

## 缺什么证据 / 未验证项（如实）

- 00~11 号日志头无 commit 行（有 date/node）；采集树以 12~17 号锚点为参照。
- **04/05 号变异证据不完整**：日志标题称变异，但正文只有全绿 IT 套件输出，未记录「注入后变红」的过程；
  复核须向原负责人核实变异负控原始输出的下落，或复跑变异探针补证。
- 采集环境 node v24.19.0 与当前基线 v22.23.4 不同；未在当前 dev 树复跑。