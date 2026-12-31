# Test Strategy: `tests/mocks/faults.mjs`

Source: `tests/mocks/faults.mjs`
Source-SHA256: `04c9f47a637023d0ad4821156d196480bdd40dcb5f5c9c5fb5e88e888e27a82d`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
离线、超时、限流、401/403、5xx、畸形 JSON、挑战过期与磁盘满的确定性注入。

## Verification
tests/mock-framework.test.mjs; tests/mock-boundary-integration.test.mjs
