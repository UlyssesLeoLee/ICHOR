# Test Strategy: `tests/mock-boundary-integration.test.mjs`

Source: `tests/mock-boundary-integration.test.mjs`
Source-SHA256: `278d0d6b9c1eb8110695b7a995409640da5267bec683a1349c495f3317a12c5f`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
注入时钟/存储/JWKS fetch，验证挑战注册、重放拒绝、离线回收、验签/过期与故障传播。

## Verification
node --test tests/mock-boundary-integration.test.mjs
