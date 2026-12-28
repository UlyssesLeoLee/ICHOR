# Technical Design: `server/ai/assertion-guard/handler.mjs`

Source: `server/ai/assertion-guard/handler.mjs`
Source-SHA256: `b99a84845324480241120b92c2e0afb04a9b00a2ce6ac2c14ae8ffe5d57d386b`
Design authority: `docs/69-ATS416-ASSERTION-GUARD.md §3.3`

## Responsibility

`createAssertionGuardHandler({analyzer?})` 实现 contract/analyze/auto-commit/auto-merge 路由、1MB body 上限、400/403/404/405/500 结构化脱敏，非本族路径返回 false。

## Verification

tests/ats416-assertion-guard.test.mjs; tests/ats416-assertion-guard-it.test.mjs; tests/ats416-mutation.test.mjs
