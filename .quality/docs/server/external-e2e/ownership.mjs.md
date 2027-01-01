# Technical Design: `server/external-e2e/ownership.mjs`

Source: `server/external-e2e/ownership.mjs`
Source-SHA256: `0000000000000000000000000000000000000000000000000000000000000000`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
ai-external-e2e-github-ownership/v1 纯核心：GitHub origin 解析、授权仓库白名单校验与大小写不敏感归属交集。

## Verification
tests/external-e2e-catalog.test.mjs; docs/evidence/EXTERNAL-E2E/github-repos.json
