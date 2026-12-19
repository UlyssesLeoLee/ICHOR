# ATS-602 证据索引（README，W3 治理补写）

> W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`）。
> **全部数字摘自本目录既有日志实测输出，未新增任何测试**。

## 交付物概述

跨引擎用例模型与移动端 Flow 导入映射：映射规则与导入报告，不支持的步骤保留原文并标记
（不静默丢弃）；三轮评审反例（14 反例 / N1-N3 / T1-T3 token 规则）。

## commit 锚点（日志实测）

- `09-environment-declaration.log`：tree `664dcc7ef55fc1c1d05ffe6331f2f9925ba1a0fa`。
- 其余日志头只有 date（2026-11-09T08:58:46Z），采集树以 09 号为锚点。

## 日志索引（13 份）

| 日志 | 内容 | 实测结果 |
|---|---|---|
| `01-node-test-mobile-import-ut.log` | 导入 UT | tests 87 / pass 87 / fail 0 |
| `02-node-test-mobile-import-it.log` | 导入 IT | tests 17 / pass 17 / fail 0 |
| `03-probe-mobile-import.log` | 映射规则并排探针 | 输出记录；日志尾明示「**未验证真机 Flow 执行**（属 ATS-603，本机无 Android 模拟器）」 |
| `03b/03c/03d-round{1,2,3}-review-probes.log` | 三轮评审反例 | 各 RESULT: OK |
| `04-coverage-mobile-import.log` | 行/分支覆盖率 | 87/87，含覆盖表 |
| `05-node-test-full.log` | 全量 | tests 1478 / pass 1474 / fail 0 / skipped 4 |
| `06-quality-gates.log` | ATS-301 门禁 + 更新器 | RESULT: OK；26 个更新器共存、幂等 |
| `07-python-gates.log` | pytest | 53 passed / 2 warnings |
| `08-wbs-row.log` | WBS 行与总览 | 输出记录 |
| `09-environment-declaration.log` | 环境声明 | tree 664dcc7（事实记录） |
| `10-checksums.log` | 发布清单 | RESULT: OK |

## 缺什么证据 / 未验证项（如实）

- **未验证真机 Flow 执行**（03 号日志尾原文声明）：本目录证明的是导入映射与报告，不是移动端执行。
- 多数日志头无 commit 行，以 09 号 tree 锚点定位；采集 node v24.19.0 与当前基线 v22.23.4 不同；未在当前 dev 树复跑。
- 参考：当前 dev 树 `node --test tests/mobile-import-it.test.mjs` 17 项全绿
  （`docs/evidence/baseline-failures/mobile-import-it.log`，W2.5.3 分诊排除项）。