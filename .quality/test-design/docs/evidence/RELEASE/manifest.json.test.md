# Test Design: `docs/evidence/RELEASE/manifest.json`

Source: `docs/evidence/RELEASE/manifest.json`
Source-SHA256: `a996bc1262667454752fcad3e20596e42ea6cf0c757f85cb7815db0b493763b7`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

tools/build_release_bundle.mjs --verify
