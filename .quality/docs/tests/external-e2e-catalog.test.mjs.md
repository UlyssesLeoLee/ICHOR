# Technical Design: `tests/external-e2e-catalog.test.mjs`

Source: `tests/external-e2e-catalog.test.mjs`
Source-SHA256: `6bf914a7945b6844dfe14d87799cd0ba452ace4b78e5526dff220f429ba6522d`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
外部 E2E 目录册 11 组 UT：契约、UID、去重、产物过滤、混合框架、命令模板、优先级、CSV 回环与负控。

## Verification
node --test tests/external-e2e-catalog.test.mjs
