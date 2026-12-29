# Test Design: `docs/api/openapi.json`

Source: `docs/api/openapi.json`
Source-SHA256: `bca236c398d89b5a2a9024f87708480a262f1e395d997e3d600e7a7e30a5216d`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

tools/gen_openapi.mjs; tests/ats511-api-contract.test.mjs
