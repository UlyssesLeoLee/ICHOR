# Technical Design: `tests/mocks/factory.mjs`

Source: `tests/mocks/factory.mjs`
Source-SHA256: `feea2d9e3c951aa7b2e74d2e3c88a07cb052128f2fe68f770cfb528b852ee6cf`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
可组合 mock 工厂（时钟/fetch/存储/适配器/模型提供方）与命名注册表，带调用历史、严格期望与事务回滚。

## Verification
tests/mock-framework.test.mjs; tests/mock-boundary-integration.test.mjs
