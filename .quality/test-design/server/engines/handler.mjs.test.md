# Test Design: `server/engines/handler.mjs`

Source: `server/engines/handler.mjs`
Source-SHA256: `bc326e2a55c1e840e9fe731d9d86d5e79020af54ef8546cece86504913f7b6d1`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

tests/ats304-it.test.mjs
