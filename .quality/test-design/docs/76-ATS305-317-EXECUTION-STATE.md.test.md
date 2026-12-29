# Test Design: `docs/76-ATS305-317-EXECUTION-STATE.md`

Source: `docs/76-ATS305-317-EXECUTION-STATE.md`
Source-SHA256: `8254f543d765ccf7dfc397791e66309767c066ac664ffc722592303e2a2372a3`
Design authority: docs/77-DEV-WBS-2026-12-W12B.md

## Test Strategy

真实 CLI/浏览器条件实测、可复算 SHA-256 清单、故障注入与负控、证据守卫与幂等/顺序无关。

## Verification

tests/ats305-state-machine.test.mjs; tests/ats317-fault-injection.test.mjs
