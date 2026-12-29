# Test Design: `docs/evidence/RELEASE/sbom.spdx.json`

Source: `docs/evidence/RELEASE/sbom.spdx.json`
Source-SHA256: `cb3a3cf931fc5f1bc784d772822f9a5259e9d18f8b917f83e4938755eca5f838`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

tools/build_release_bundle.mjs
