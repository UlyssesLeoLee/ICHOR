# Technical Design: `server/remote-runner/isolation.mjs`

Source: `server/remote-runner/isolation.mjs`
Source-SHA256: `1d6790eadae08e4be80c4e2d50db21625765f5ecb2887950b8e318242d016a93`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
ATS-504 精确 Git SHA 工作树、路径/符号链接包含校验、CPU/时长/输出配额与清理（ai-remote-workspace/v1）。

## Verification
tests/ats504-isolation.test.mjs; tools/ats504-probes/worktree-isolation.mjs
