# Test Design: `docs/evidence/RELEASE/manifest.json`

Source: `docs/evidence/RELEASE/manifest.json`
Source-SHA256: `f24429e00235bb70cd1d6f85c595907b8cdac0ac4ce32099eea60414d484316b`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

tools/build_release_bundle.mjs --verify
