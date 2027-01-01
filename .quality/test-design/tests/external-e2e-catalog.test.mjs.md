# Test Strategy: `tests/external-e2e-catalog.test.mjs`

Source: `tests/external-e2e-catalog.test.mjs`
Source-SHA256: `5984ff6b97a545e65a6cf66775ea1851ad52ba85d4aff36e19a391eebc88a6c2`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
纯核心确定性断言与 TMS parseCasesCsv 回环，不触碰外部项目、不执行任何外部命令。

## Verification
node --test tests/external-e2e-catalog.test.mjs
