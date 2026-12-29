# Test Design: `server/engines/contract.mjs`

Source: `server/engines/contract.mjs`
Source-SHA256: `ecf3c63b639b11d4e6dcc812d76f6a24adc1a316db3ce3c9649f24d3862f5512`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

tests/ats304-adapter.test.mjs; tests/ats304-it.test.mjs
