# Test Strategy: `server/control-plane/oidc.mjs`

Source: `server/control-plane/oidc.mjs`
Source-SHA256: `37612ba2cd2fc45db8817764ce44e9a83d57a8bf00a606c6d2ebefa63c2ab8d1`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
RS256/ES256 验签、issuer/audience/exp/nbf/nonce、会话签发/过期/人工撤销与负控。

## Verification
tests/ats507-oidc-rbac.test.mjs
