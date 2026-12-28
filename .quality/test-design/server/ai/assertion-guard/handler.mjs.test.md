# Test Design: `server/ai/assertion-guard/handler.mjs`

Source: `server/ai/assertion-guard/handler.mjs`
Source-SHA256: `b99a84845324480241120b92c2e0afb04a9b00a2ce6ac2c14ae8ffe5d57d386b`
Design authority: `docs/69-ATS416-ASSERTION-GUARD.md §4`

## Test Strategy

模拟与真实 HTTP（freePort + ATS_DATA_DIR + ATS_PORT）覆盖路由、403 恒拒、1MB body 上限、400/404/405/500 结构化脱敏、无 canary/绝对路径泄漏；M11/M12 注入负控红绿成对。

## Verification

tests/ats416-assertion-guard.test.mjs; tests/ats416-assertion-guard-it.test.mjs; tests/ats416-mutation.test.mjs
