# Test Strategy: `server/remote-runner/evidence-store.mjs`

Source: `server/remote-runner/evidence-store.mjs`
Source-SHA256: `0d1f7b47afd32446db42c712bbe154380bc2903dca2f7c9b9d2343a4fe22c4cf`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
租户键隔离、分段幂等/冲突、续传状态、校验和失配、签名 URL 过期与生命周期仅删证据。

## Verification
tests/ats509-s3-sync.test.mjs; tools/ats509-probes/s3-evidence.mjs
