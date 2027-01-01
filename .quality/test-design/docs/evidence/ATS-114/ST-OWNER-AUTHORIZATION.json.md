# Test Strategy: `docs/evidence/ATS-114/ST-OWNER-AUTHORIZATION.json`

Source: `docs/evidence/ATS-114/ST-OWNER-AUTHORIZATION.json`
Source-SHA256: `4d0d95cce1ab5781391b65d72442c0bc0879b4738a2d4ffdac63274a9f07ef19`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
仅允许真实 GitHub Actions Runner 元数据、精确范围 ST-013/014、原文 SHA-256 一致；本机无 Runner 元数据必须拒绝。

## Verification
tools/ats114-probes/external-env-probe.mjs; docs/evidence/ATS-114/st-013-physical-offline.json; docs/evidence/ATS-114/st-014-lan-peer.json
