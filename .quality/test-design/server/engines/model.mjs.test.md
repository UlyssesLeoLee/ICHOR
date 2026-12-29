# Test Design: `server/engines/model.mjs`

Source: `server/engines/model.mjs`
Source-SHA256: `6d1b4ba78b00b4637b923cd40126ec65a4d051de25919ff43e9f664025d97c3f`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

tests/ats304-adapter.test.mjs
