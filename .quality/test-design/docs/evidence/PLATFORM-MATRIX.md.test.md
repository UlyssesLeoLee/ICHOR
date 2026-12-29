# Test Design: `docs/evidence/PLATFORM-MATRIX.md`

Source: `docs/evidence/PLATFORM-MATRIX.md`
Source-SHA256: `a925ceeb4539f237f19a8bf7f0e94ab98a9b75c4b014f77819815ee1a98c6846`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

tests/ats316-platform-matrix.test.mjs
