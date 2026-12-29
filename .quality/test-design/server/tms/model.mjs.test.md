# Test Design: `server/tms/model.mjs`

Source: `server/tms/model.mjs`
Source-SHA256: `2c9033391778e39db7848b12e561e53543b52a04526a73b85fc542910a647c97`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §1–§2

## Test Strategy

确定性摘要、篡改检测、JUnit/CSV 往返与透明加权公式校验；负控覆盖审计链篡改与禁用动作。

## Verification

tests/tms-core.test.mjs; tests/tms-it.test.mjs
