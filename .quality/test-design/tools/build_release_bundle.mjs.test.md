# Test Design: `tools/build_release_bundle.mjs`

Source: `tools/build_release_bundle.mjs`
Source-SHA256: `34b7d21b5dccc4d0c62491c6388375f15248ad830956c3f41d89f13e9ecbceb2`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

docs/evidence/RELEASE/manifest.json; docs/evidence/RELEASE/verify-log.txt
