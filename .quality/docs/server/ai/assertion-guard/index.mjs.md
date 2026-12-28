# Technical Design: `server/ai/assertion-guard/index.mjs`

Source: `server/ai/assertion-guard/index.mjs`
Source-SHA256: `7fa99c200393c52f6642f9001fd77f4c8ddf8e19117a5fe3cac30e7543020218`
Design authority: `docs/69-ATS416-ASSERTION-GUARD.md §2`

## Responsibility

`ai-assertion-guard/v1` 统一导出入口，供集成者在会话闸门后挂载 handler。

## Verification

tests/ats416-assertion-guard.test.mjs; tests/ats416-assertion-guard-it.test.mjs
