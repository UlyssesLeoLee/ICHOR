# Technical Design: `server/control-plane/oidc.mjs`

Source: `server/control-plane/oidc.mjs`
Source-SHA256: `37612ba2cd2fc45db8817764ce44e9a83d57a8bf00a606c6d2ebefa63c2ab8d1`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
ATS-507 OIDC/JWKS 验签与会话生命周期（ai-oidc-session/v1）。

## Verification
tests/ats507-oidc-rbac.test.mjs
