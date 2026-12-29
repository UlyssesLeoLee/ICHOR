# Test Design: `server/engines/store.mjs`

Source: `server/engines/store.mjs`
Source-SHA256: `8046837f2c490c1616e0ae76321f353ffc123bc99e482d93e5a5c719ddcdb4e3`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

tests/ats304-it.test.mjs
