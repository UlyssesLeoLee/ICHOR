# Technical Design: `server/tms/model.mjs`

Source: `server/tms/model.mjs`
Source-SHA256: `37e65a4a67f3afdd307ba6433da4b9b442b29833daac1a49235c95fd9ba8b5c9`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §1–§2

## Responsibility

纯核心（仅 node:crypto）：用例元数据版本与评审门、计划/结果/缺陷、审计哈希链、JUnit/CSV 往返、追溯矩阵、发布就绪度与趋势。

## Verification

tests/tms-core.test.mjs; tests/tms-it.test.mjs
