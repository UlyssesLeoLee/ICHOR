# Test Strategy: `tools/external-e2e/discover.mjs`

Source: `tools/external-e2e/discover.mjs`
Source-SHA256: `c615264a2b94edd97f0bdab3c1a95f324b0df079d4514c910ede4a49cfb6272a`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
只读文件元数据与 SHA-256；目录册摘要覆盖项目根与逐文件 UID/相对路径/SHA/框架；排除明细透明可复核。

## Verification
docs/evidence/EXTERNAL-E2E/discovery.json; docs/evidence/EXTERNAL-E2E/discovery.md; docs/evidence/EXTERNAL-E2E/cases.csv
