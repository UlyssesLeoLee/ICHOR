# Test Design: `docs/api/events.schema.json`

Source: `docs/api/events.schema.json`
Source-SHA256: `e98afcf0c3fc8c5c3ede4206c49088713cdbccfc9d82dd04989bd4ebf6a7fe2b`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

tools/gen_openapi.mjs; tests/ats511-api-contract.test.mjs
