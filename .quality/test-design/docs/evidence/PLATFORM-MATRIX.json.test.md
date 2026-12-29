# Test Design: `docs/evidence/PLATFORM-MATRIX.json`

Source: `docs/evidence/PLATFORM-MATRIX.json`
Source-SHA256: `cac4e6416fe587114092246098fe704de4b0740b24208a3b57b47fda6aaad474`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

tools/probe_platform_matrix.mjs; tests/ats316-platform-matrix.test.mjs
