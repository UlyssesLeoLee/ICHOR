# Test Design: `tools/build_release_bundle.mjs`

Source: `tools/build_release_bundle.mjs`
Source-SHA256: `4b4b3d2bc0039e59ae8b05cbf7c230de47750d15d3a17c30ed575055698dcf07`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

docs/evidence/RELEASE/manifest.json; docs/evidence/RELEASE/verify-log.txt
