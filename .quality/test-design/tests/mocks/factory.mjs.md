# Test Strategy: `tests/mocks/factory.mjs`

Source: `tests/mocks/factory.mjs`
Source-SHA256: `feea2d9e3c951aa7b2e74d2e3c88a07cb052128f2fe68f770cfb528b852ee6cf`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
路由匹配、序列耗尽、未匹配请求拒绝、回滚事务、注册表隔离与自动重置。

## Verification
tests/mock-framework.test.mjs; tests/mock-boundary-integration.test.mjs
