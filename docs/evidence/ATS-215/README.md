# ATS-215 证据索引（README，W3 治理补写）

> W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`）。
> **全部数字摘自本目录既有日志实测输出，未新增任何测试**。

## 交付物概述

Trace/附件定位与执行前后对照（证据工作台）：从失败用例 2 次点击内找到 Trace、附件显示归档时的
SHA-256 与文件时间、两个界面共用同一份定位实现；真实浏览器系统测试 40 项与点击预算负控。

## commit 锚点

- **日志头未写 commit 行**（多为测试/构建原始输出）；06/10/15/21 号门禁日志记 node v24.19.0。
  复核须向原负责人确认采集树或复跑取新锚点。

## 日志索引（24 份）

| 日志 | 内容 | 实测结果 |
|---|---|---|
| `01-node-test-evidence-workbench-ut.log` | 工作台 UT | tests 22 / pass 22 / fail 0 |
| `02-node-test-full.log` / `02b-…-concurrency-2.log` | 全量（两种并发） | 各 tests 1592 / pass 1583 / fail 0 / skipped 9 |
| `03-system-test.log` | 真实浏览器 ST | RESULT: 40/40 |
| `04-next-static-export-build.log` | Next 静态导出 | 构建输出 |
| `05-wbs-row-and-updaters.log` | 更新器共存 | RESULT: OK -- 28 个更新器共存、幂等 |
| `06-quality-gates.log` | ATS-301 门禁 | RESULT: OK |
| `07-generated-catalog-guard.log` | 生成目录守卫 pytest | 7 passed（两次） |
| `07-node-test-full-rerun.log` | 全量复跑 | tests 1497 / pass 1480 / fail 0 / skipped 17 |
| `08-click-budget-negative-control.log` | 点击预算负控（不改产品源码） | RESULT: 39/40——ST-9 在负控场景记 3 次点击（**预期红**，证明 2 点击预算断言有判别力），其余 PASS |
| `08-system-test-rerun.log` / `09-…-rerun.log` / `10-…-rerun.log` | ST/构建/门禁复跑 | 40/40 / 构建输出 / RESULT: OK |
| `11~15-final-*` | 终验 UT/全量/ST/构建/门禁 | 22/22；1497 项 1488 过 0 败 9 skip；40/40；构建输出；RESULT: OK |
| `16-final-ut-after-dev-merge.log` | dev 合并后 UT | 22/22 |
| `17-final-full-after-dev-merge.log` | dev 合并后全量**首跑** | tests 1371 / pass 1346 / **fail 20** / skipped 5——失败样例为 `spawn UNKNOWN`、fixtures 无 node_modules 等环境类错误（日志未附逐项归因） |
| `18-final-full-after-dev-merge.log` | 同场景**复跑** | tests 1500 / pass 1491 / fail 0 / skipped 9 |
| `19/20/21-final-*-after-dev-merge.log` | ST / 构建 / 门禁 | 40/40 / 构建输出 / RESULT: OK |

## 缺什么证据 / 未验证项（如实，复核必读）

- **17 号首跑 20 败 vs 18 号复跑 0 败**：两份同名日志是首跑/复跑关系，失败样例呈环境类特征
  （spawn UNKNOWN、依赖缺失），但日志未附逐项归因与两次运行环境差异说明；复核须核实首跑失败归因，
  不得仅以复跑全绿覆盖首跑记录。
- 日志头无 commit 锚点；多轮全量数字（1592/1497/1371/1500）属不同树/轮次，不得混用。
- 未在当前 dev 树复跑；ST 需真实浏览器与依赖安装，超出治理边界。