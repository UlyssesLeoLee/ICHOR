# Test Design: `server/engines/state-machine.mjs`

Source: `server/engines/state-machine.mjs`
Source-SHA256: `d3443a57a5bc0281fd79343dfaf4d38adf22a6da913618d1e43d9b721400ba6d`
Design authority: docs/77-DEV-WBS-2026-12-W12B.md

## Test Strategy

真实 CLI/浏览器条件实测、可复算 SHA-256 清单、故障注入与负控、证据守卫与幂等/顺序无关。

## Verification

tests/ats305-state-machine.test.mjs
