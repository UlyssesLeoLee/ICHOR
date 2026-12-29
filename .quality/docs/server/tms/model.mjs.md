# Technical Design: `server/tms/model.mjs`

Source: `server/tms/model.mjs`
Source-SHA256: `2c9033391778e39db7848b12e561e53543b52a04526a73b85fc542910a647c97`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §1–§2

## Responsibility

纯核心（仅 node:crypto）：用例元数据版本与评审门、计划/结果/缺陷、审计哈希链、JUnit/CSV 往返、追溯矩阵、发布就绪度与趋势。

## Verification

tests/tms-core.test.mjs; tests/tms-it.test.mjs
