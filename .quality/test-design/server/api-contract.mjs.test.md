# Test Design: `server/api-contract.mjs`

Source: `server/api-contract.mjs`
Source-SHA256: `4cea9da86925f7899798f9abe2f8bec97b94bf28c2eacac9561e0c29e1a252a7`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

tests/ats511-api-contract.test.mjs
