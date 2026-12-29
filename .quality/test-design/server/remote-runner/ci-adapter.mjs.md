# Test Strategy: `server/remote-runner/ci-adapter.mjs`

Source: `server/remote-runner/ci-adapter.mjs`
Source-SHA256: `5ec1b24fa1b0ccdd07805f6f6d6cdcdc69f13301a36a590e091fe890365b82a4`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
主机白名单、幂等派发、伪造/重复 webhook 拒绝与 runId↔jobId↔commit 双向追踪。

## Verification
tests/ats505-ci-adapter.test.mjs; tools/ats505-probes/ci-backfill.mjs
