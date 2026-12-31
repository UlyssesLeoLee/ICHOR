# Test Strategy: `tests/mock-framework.test.mjs`

Source: `tests/mock-framework.test.mjs`
Source-SHA256: `b46c95e79416378686aaeb0613219c50a5d7a3413427cb46f0ff065f1abd6400`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
契约正负控、严格路由、故障注入、回滚、适配器协商与注册表隔离。

## Verification
node --test tests/mock-framework.test.mjs
