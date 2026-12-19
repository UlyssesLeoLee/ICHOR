# ATS-203 证据索引（README，W3 治理补写）

> W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`）。
> **全部数字摘自本目录既有日志实测输出，未新增任何测试**。本目录另有原负责人写的
> `ATS-203-SUMMARY.md`（交付期总结），本 README 是复核入口索引，不替代它。

## 交付物概述

动态/参数化/项目矩阵索引回归数据集：参数化循环/模板标题/重名/describe 路径/对称与非对称项目矩阵/
重复发现确定性；静态与权威两种索引都断言，并经变异测试（UT/IT/ST 三层）验证判别力。

## commit 锚点

- 日志为测试原始输出，**头部未写 commit 行**；交付树与过程见 `ATS-203-SUMMARY.md`（其中记录
  dev 合并后 28 个更新器共存回归等）。复核须向原负责人确认采集 commit 或复跑取新锚点。

## 日志索引（9 份日志 + SUMMARY）

| 日志 | 内容 | 实测结果（交付期，有 Playwright CLI 环境） |
|---|---|---|
| `dataset-test-run.log` | tests/ats203-regression-dataset.test.mjs | tests 11 / pass 11 / fail 0 |
| `it-test-run.log` | IT | tests 9 / pass 9 / fail 0 |
| `st-test-run.log` | ST | tests 8 / pass 8 / fail 0 |
| `full-test-suite.log` | 全量 | tests 1590 / pass 1573 / fail 0 / skipped 17 |
| `mutants-output.log` / `mutants-it-output.log` / `mutants-st-output.log` | 三层变异负控 | 各 RESULT: OK -- baseline passed and every mutant was caught |
| `check-wbs-updaters.log` | 更新器共存 | RESULT: OK -- 28 个更新器共存、幂等 |
| `wbs-verify.log` | 本行 --verify-only | 输出记录（SUMMARY 记 PASS） |

## 缺什么证据 / 未验证项（如实，复核必读）

- **当前环境 4 项 ST 变红**：`BASELINE-FAILURES.md` #1~#4（ST-ATS-203-002/004/006/007）因环境缺
  Playwright CLI 报 `PLAYWRIGHT_NOT_INSTALLED`——**环境缺失，非产品缺陷**；本目录 `st-test-run.log`
  的 8/8 是交付期有 CLI 环境的实测。复核结论必须显式处置该分诊（环境补齐后复跑），不得视而不见。
- 日志头无 commit/node 版本行；未在当前 dev 树复跑（需依赖安装，超出治理边界）。