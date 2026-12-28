# Test Design: `server/ai/assertion-guard/index.mjs`

Source: `server/ai/assertion-guard/index.mjs`
Source-SHA256: `7fa99c200393c52f6642f9001fd77f4c8ddf8e19117a5fe3cac30e7543020218`
Design authority: `docs/69-ATS416-ASSERTION-GUARD.md §4`

## Test Strategy

校验统一入口导出完整契约 API 与 handler，供集成者按 `docs/69-DEV-WBS-2026-12-W7.md` §4 串行接线。

## Verification

tests/ats416-assertion-guard.test.mjs; tests/ats416-assertion-guard-it.test.mjs
