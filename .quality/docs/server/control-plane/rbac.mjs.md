# Technical Design: `server/control-plane/rbac.mjs`

Source: `server/control-plane/rbac.mjs`
Source-SHA256: `ded63458a396e9286a3336eb6a6acb105631060d2ba667f00de21f2cf9a57731`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
ATS-508 Viewer/Editor/Executor/Admin 默认拒绝权限矩阵与 SHA-256 哈希链审计（ai-rbac-audit/v1）。

## Verification
tests/ats507-oidc-rbac.test.mjs
