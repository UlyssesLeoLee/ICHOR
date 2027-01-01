# Test Strategy: `server/external-e2e/ownership.mjs`

Source: `server/external-e2e/ownership.mjs`
Source-SHA256: `0000000000000000000000000000000000000000000000000000000000000000`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
仅接受 github.com 的 HTTPS/SSH/SCP 形态；白名单强制排序、去重与摘要校验；第三方与非 git 目录永不匹配。

## Verification
tests/external-e2e-catalog.test.mjs; docs/evidence/EXTERNAL-E2E/github-repos.json
