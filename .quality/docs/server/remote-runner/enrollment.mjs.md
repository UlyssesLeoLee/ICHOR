# Technical Design: `server/remote-runner/enrollment.mjs`

Source: `server/remote-runner/enrollment.mjs`
Source-SHA256: `f3967708292b557ebdc9c4d2a78cf240a9668bcec4d5c7d1e8eff37383e75da4`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
ATS-503 Ed25519 节点挑战注册、请求签名、重放防护与断线重连租约回收（ai-remote-node/v1）。

## Verification
tests/ats503-enrollment.test.mjs; tools/ats503-probes/enrollment-reconnect.mjs
