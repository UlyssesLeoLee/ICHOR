# Technical Design: `tests/mocks/contract.mjs`

Source: `tests/mocks/contract.mjs`
Source-SHA256: `4f81d1dd9dc16c08b4d03d7ae570bd2d88af923e047fab71ae6e3b8780c1d1b3`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
ai-test-mock-contract/v1：10 个外部边界的最小响应契约校验器，防止 mock 形状漂移。

## Verification
tests/mock-framework.test.mjs; tools/mock-framework-probe.mjs
