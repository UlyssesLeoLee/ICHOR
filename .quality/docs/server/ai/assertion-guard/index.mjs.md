# Technical Design: `server/ai/assertion-guard/index.mjs`

Source: `server/ai/assertion-guard/index.mjs`
Source-SHA256: `de040fe9002a72bd27e2e811061d787a0434dff4a7c5d96cbd6be918767965e1`
Design authority: `docs/69-ATS416-ASSERTION-GUARD.md §2`

## Responsibility

`ai-assertion-guard/v1` 统一导出入口，供集成者在会话闸门后挂载 handler。

## Verification

tests/ats416-assertion-guard.test.mjs; tests/ats416-assertion-guard-it.test.mjs
