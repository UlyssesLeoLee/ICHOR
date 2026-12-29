# Test Design: `docs/evidence/ATS-511/ut.log`

Source: `docs/evidence/ATS-511/ut.log`
Source-SHA256: `40e0e0d9fd88da29d04e4c892bc59feaf6486e1d1e2c06f7ab164828ce35428f`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

tests/ats511-api-contract.test.mjs
