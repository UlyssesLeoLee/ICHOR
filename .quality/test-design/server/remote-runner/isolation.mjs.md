# Test Strategy: `server/remote-runner/isolation.mjs`

Source: `server/remote-runner/isolation.mjs`
Source-SHA256: `1d6790eadae08e4be80c4e2d50db21625765f5ecb2887950b8e318242d016a93`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
SHA/jobId 策略、路径包含、配额校验；真 Git 夹具探针 tools/ats504-probes/worktree-isolation.mjs。

## Verification
tests/ats504-isolation.test.mjs; tools/ats504-probes/worktree-isolation.mjs
