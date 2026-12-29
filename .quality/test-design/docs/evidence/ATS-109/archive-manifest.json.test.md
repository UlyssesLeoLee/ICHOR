# Test Design: `docs/evidence/ATS-109/archive-manifest.json`

Source: `docs/evidence/ATS-109/archive-manifest.json`
Source-SHA256: `a70ee432a6c80b3f090f285f11400297e6f86ca9e0f2946e4e8c1e8e75b93689`
Design authority: docs/77-DEV-WBS-2026-12-W12B.md

## Test Strategy

真实 CLI/浏览器条件实测、可复算 SHA-256 清单、故障注入与负控、证据守卫与幂等/顺序无关。

## Verification

tools/ats109-probes/verify-archive-chain.mjs
