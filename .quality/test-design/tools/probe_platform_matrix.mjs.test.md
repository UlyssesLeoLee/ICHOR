# Test Design: `tools/probe_platform_matrix.mjs`

Source: `tools/probe_platform_matrix.mjs`
Source-SHA256: `fe329a00ba4ef3c8cd63e3d400131177ccf926f41228232c4a593b503cc6dd77`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

tests/ats316-platform-matrix.test.mjs
