# Technical Design: `server/remote-runner/enrollment.mjs`

Source: `server/remote-runner/enrollment.mjs`
Source-SHA256: `558e52a78570a0e5d1721ef2494f4d8d190f140a07d5814e584fc9e5d8678312`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
ATS-503 Ed25519 节点挑战注册、请求签名、重放防护与断线重连租约回收（ai-remote-node/v1）。

## Verification
tests/ats503-enrollment.test.mjs; tools/ats503-probes/enrollment-reconnect.mjs
