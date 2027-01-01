# Test Strategy: `tests/external-e2e-catalog.test.mjs`

Source: `tests/external-e2e-catalog.test.mjs`
Source-SHA256: `6bf914a7945b6844dfe14d87799cd0ba452ace4b78e5526dff220f429ba6522d`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
纯核心确定性断言与 TMS parseCasesCsv 回环，不触碰外部项目、不执行任何外部命令。

## Verification
node --test tests/external-e2e-catalog.test.mjs
