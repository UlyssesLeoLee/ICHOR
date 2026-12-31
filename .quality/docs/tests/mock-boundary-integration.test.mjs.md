# Technical Design: `tests/mock-boundary-integration.test.mjs`

Source: `tests/mock-boundary-integration.test.mjs`
Source-SHA256: `278d0d6b9c1eb8110695b7a995409640da5267bec683a1349c495f3317a12c5f`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
统一 Mock 驱动真实业务核心的联动测试（ATS-503 注册核心与 ATS-507 OIDC 验签）。

## Verification
node --test tests/mock-boundary-integration.test.mjs
