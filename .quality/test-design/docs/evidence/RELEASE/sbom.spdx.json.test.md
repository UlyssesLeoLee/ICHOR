# Test Design: `docs/evidence/RELEASE/sbom.spdx.json`

Source: `docs/evidence/RELEASE/sbom.spdx.json`
Source-SHA256: `86cf49487fd36b3f8a030b3cf933264ea27f0236107daf74c4ed77c9277dd639`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

tools/build_release_bundle.mjs
