# Technical Design: `tools/external-e2e/github-sync.mjs`

Source: `tools/external-e2e/github-sync.mjs`
Source-SHA256: `0000000000000000000000000000000000000000000000000000000000000000`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
所有者 GitHub 可访问仓库权威白名单同步器：经已认证 gh api 抓取 owner/collaborator/organization_member 仓库清单并生成摘要。

## Verification
docs/evidence/EXTERNAL-E2E/github-repos.json
