# Test Design: `docs/evidence/ATS-317/ut.log`

Source: `docs/evidence/ATS-317/ut.log`
Source-SHA256: `fe4e60576a993718539a5dd8278d6b60388924778a2873d8f29ab9d52676cd66`
Design authority: docs/77-DEV-WBS-2026-12-W12B.md

## Test Strategy

真实 CLI/浏览器条件实测、可复算 SHA-256 清单、故障注入与负控、证据守卫与幂等/顺序无关。

## Verification

tests/ats317-fault-injection.test.mjs
