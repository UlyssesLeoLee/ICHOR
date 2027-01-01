# Technical Design: `tests/external-e2e-catalog.test.mjs`

Source: `tests/external-e2e-catalog.test.mjs`
Source-SHA256: `5984ff6b97a545e65a6cf66775ea1851ad52ba85d4aff36e19a391eebc88a6c2`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
外部 E2E 目录册 11 组 UT：契约、UID、去重、产物过滤、混合框架、命令模板、优先级、CSV 回环与负控。

## Verification
node --test tests/external-e2e-catalog.test.mjs
