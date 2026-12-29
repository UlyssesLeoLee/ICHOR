# Test Design: `docs/evidence/ATS-305/ut.log`

Source: `docs/evidence/ATS-305/ut.log`
Source-SHA256: `15f94448ef81e9eca1f80eab04a09959c8a6a4d4bd2642c6b71ea82b2c977926`
Design authority: docs/77-DEV-WBS-2026-12-W12B.md

## Test Strategy

真实 CLI/浏览器条件实测、可复算 SHA-256 清单、故障注入与负控、证据守卫与幂等/顺序无关。

## Verification

tests/ats305-state-machine.test.mjs
