# Test Design: `tools/gen_openapi.mjs`

Source: `tools/gen_openapi.mjs`
Source-SHA256: `488e02dd686eec513b51e66ba7187aee990ffe440daee0edc4c45f26f51f7ed9`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

tests/ats511-api-contract.test.mjs
