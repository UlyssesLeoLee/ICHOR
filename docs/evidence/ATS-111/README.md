# ATS-111 证据索引（README，W3 治理补写）

> 本 README 由 W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`），
> 作为复核入口。**全部数字摘自本目录既有日志实测输出，未新增任何测试**。

## 交付物概述

工作台可用性、加载错误、键盘与反馈设计：四态（empty/error/cancelled/loading）+ 无项目态可辨识且带 label/detail/hint/role；
核心流程可纯键盘完成（skip-link、Tab 序、Escape/Enter、对话框焦点归还）；轮询失败标记陈旧行；真实浏览器系统测试 79 项。

## commit 锚点

- **多数日志头未写 commit 锚点**（01/02/03/04/05 等直接以测试输出开头）——如实登记为证据缺口。
- `04b-falsifiability.log` 记录了两个修复前基线树的对照：`cb742ca`（A）与 `9e305e7`（B）。

## 日志索引（12 份）

| 日志 | 内容 | 实测结果 |
|---|---|---|
| `01-node-test-workbench-state-ut.log` | 工作台状态模型 UT | pass 55 / fail 0 |
| `02-node-test-full.log` | 全量 node --test | pass 1878 / fail 0 / skipped 24（skip 含 sample-wdio 无 node_modules、ATS-107 npm ci EALLOWREMOTE 等环境项） |
| `03-system-test.log` | 真实浏览器系统测试 | RESULT: 79/79 |
| `04-mutation-evidence.log` | 模型/键盘/轮询变异负控 | RESULT: 27/27（每个变异均被对应测试捕捉变红） |
| `04b-falsifiability.log` | 可证伪性：两个修复前基线树 A=`cb742ca`、B=`9e305e7` | 绑定检查在对应基线必须红：A 树 55/79（24 项红）、B 树 72/79（7 项红），均 PASS（负控成立） |
| `04b-prefix-build-{A,B}.log` | A/B 基线树静态导出构建 | 构建输出记录 |
| `04b-prefix-system-test-{A,B}.log` | A/B 基线树系统测试原始输出 | 各自绑定检查 FAIL（预期红） |
| `05-next-static-export-build.log` | Next.js 16.4.5 静态导出 | Compiled successfully，静态页生成 |
| `06-wbs-row-and-updaters.log` | WBS 行与更新器共存 | RESULT: OK -- 36 个更新器共存、幂等 |
| `07-quality-gates.log` | ATS-301 门禁（node v24.19.0） | WBS helper + ADR 引用 + 端口审计全过，RESULT: OK |

## 缺什么证据 / 未验证项（如实）

- **commit 锚点缺失**：除 04b 提及基线 `cb742ca`/`9e305e7` 外，各日志头无 commit/日期/node 版本行；复核须先向原负责人确认采集树，或按命令复跑取得带锚点新日志。
- 04b 的 55/79、72/79 是**修复前基线上的预期红**（可证伪性证明），与 03 号整改后 79/79 属不同树，复核不得混用数字。
- 07 号在 node v24.19.0 下采集，与其余日志环境可能不同（日志头未写版本处无法确认）。
- 未在当前 dev 树复跑；系统测试需真实浏览器与依赖安装，超出治理边界。