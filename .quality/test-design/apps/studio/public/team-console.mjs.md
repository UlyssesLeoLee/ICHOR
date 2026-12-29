# Test Strategy: `apps/studio/public/team-console.mjs`

Source: `apps/studio/public/team-console.mjs`
Source-SHA256: `0fcdaee9b1d7d6b8dec4ba2e84825f464732ed8a5e156324b11458c6874bca5f`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
客户端矩阵与服务端 RBAC 一致性、角色按钮禁用、HTML 转义、真 Chromium 零错误。

## Verification
tests/ats513-team-console.test.mjs; tools/ats513-probes/team-console.mjs
