# Test Design: `docs/evidence/ATS-304/it.log`

Source: `docs/evidence/ATS-304/it.log`
Source-SHA256: `0e5fa3c8b5f6b1f1de59fed66ae709d3e6a417d028c41b82ec685ab95217de89`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

tests/ats304-it.test.mjs
