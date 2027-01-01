# Test Strategy: `tools/external-e2e/github-sync.mjs`

Source: `tools/external-e2e/github-sync.mjs`
Source-SHA256: `3479ab455a89f42396365257dceac54f1c6cb46896ea13a7f89e7a1d7a489abf`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
只写 ICHOR 内 JSON 元数据，不存储凭据；--check 检测线上清单漂移；digest 覆盖 contract+account+排序去重 repos。

## Verification
docs/evidence/EXTERNAL-E2E/github-repos.json
