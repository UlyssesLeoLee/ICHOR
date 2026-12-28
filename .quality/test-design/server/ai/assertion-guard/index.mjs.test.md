# Test Design: `server/ai/assertion-guard/index.mjs`

Source: `server/ai/assertion-guard/index.mjs`
Source-SHA256: `de040fe9002a72bd27e2e811061d787a0434dff4a7c5d96cbd6be918767965e1`
Design authority: `docs/69-ATS416-ASSERTION-GUARD.md §4`

## Test Strategy

校验统一入口导出完整契约 API 与 handler，供集成者按 `docs/69-DEV-WBS-2026-12-W7.md` §4 串行接线。

## Verification

tests/ats416-assertion-guard.test.mjs; tests/ats416-assertion-guard-it.test.mjs
