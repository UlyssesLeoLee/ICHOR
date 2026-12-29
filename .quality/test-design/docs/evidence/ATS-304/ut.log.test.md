# Test Design: `docs/evidence/ATS-304/ut.log`

Source: `docs/evidence/ATS-304/ut.log`
Source-SHA256: `a4644c9a4ffb6c71ec0e3e897e40da455e17dd7729c65b6f77260d9e613f9615`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

tests/ats304-adapter.test.mjs
