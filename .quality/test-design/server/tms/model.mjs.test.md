# Test Design: `server/tms/model.mjs`

Source: `server/tms/model.mjs`
Source-SHA256: `37e65a4a67f3afdd307ba6433da4b9b442b29833daac1a49235c95fd9ba8b5c9`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §1–§2

## Test Strategy

确定性摘要、篡改检测、JUnit/CSV 往返与透明加权公式校验；负控覆盖审计链篡改与禁用动作。

## Verification

tests/tms-core.test.mjs; tests/tms-it.test.mjs
