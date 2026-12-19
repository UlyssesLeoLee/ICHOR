# ATS-205 证据索引（README，W3 治理补写）

> W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`）。
> **全部数字摘自本目录既有日志实测输出，未新增任何测试**。

## 交付物概述

SQLite WAL Schema、版本迁移与事务：SQLite 元数据层 UT/Bridge IT、state.json 镜像与瞬时故障恢复、
CLI 往返、迁移演示与覆盖率。

## commit 锚点（日志头实测，格式规范）

- 全部日志头：commit `25b3c3d`，branch `agent/m2/seikoist-164`，node v24.19.0。
- `07-python-gates.log` 另记基线对照 commit `8300d76`。

## 日志索引（11 份）

| 日志 | 内容 | 实测结果 |
|---|---|---|
| `01-node-test-sqlite-ut.log` | SQLite UT | tests 47 / pass 47 / fail 0 |
| `02-node-test-sqlite-bridge-it.log` | Bridge IT | tests 7 / pass 7 / fail 0 |
| `03-node-test-full.log` | 全量 | tests 512 / pass 501 / fail 0 / skipped 11 |
| `04-adr-citations.log` | ADR 引用检查 | RESULT: OK |
| `05-quality-gates.log` | ATS-301 门禁 | RESULT: OK（helper+ADR+端口审计全过） |
| `06-wbs-row.log` | WBS 行 | 输出记录 |
| `07-python-gates.log` | tools/ pytest | **1 failed / 28 passed**：失败项为 ATS-506/512 marker 顺序断言，日志实证其在基线 8300d76 上同样失败（PRE-EXISTING，与本任务无关） |
| `08-metadata-layer-demo.log` | 元数据层演示 | RESULT: OK |
| `09-cli-roundtrip.log` | CLI 往返 | 输出记录 |
| `10-coverage.log` | 六个 SQLite 文件覆盖率 | 512 项同 03，含覆盖表 |
| `11-mirror-recovery.log` | 镜像瞬时故障恢复 | RESULT: the mirror recovered，exit 0 |

## 缺什么证据 / 未验证项（如实）

- 07 号的 1 项 pytest 失败为**既有失败**（基线 8300d76 复现相同），复核须核对该归因；该 marker
  顺序断言后续是否已被其他任务修复，本目录无后续日志。
- 采集环境 node v24.19.0 与当前基线 node v22.23.4 不同；未在当前 dev 树复跑。