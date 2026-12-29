# Test Strategy: `server/control-plane/rbac.mjs`

Source: `server/control-plane/rbac.mjs`
Source-SHA256: `ded63458a396e9286a3336eb6a6acb105631060d2ba667f00de21f2cf9a57731`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
四级角色 × 全动作矩阵、跨租户拒绝、AI 身份与禁用自动动作拒绝、审计链篡改检测。

## Verification
tests/ats507-oidc-rbac.test.mjs
