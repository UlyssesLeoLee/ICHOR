# Test Design: `docs/evidence/RELEASE/manifest.json`

Source: `docs/evidence/RELEASE/manifest.json`
Source-SHA256: `11d4147a9f6924aeef84ff73d1f24a9ef27f073b3b8a8e75e51f7b57092d3ea1`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

tools/build_release_bundle.mjs --verify
