# Test Strategy: `tools/external-e2e/discover.mjs`

Source: `tools/external-e2e/discover.mjs`
Source-SHA256: `0830968174f0fe19defaf0f0dbd40532d4803bdec1bef24b792317875d96a523`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
只读文件元数据与 SHA-256；目录册摘要覆盖项目根与逐文件 UID/相对路径/SHA/框架；排除明细透明可复核。

## Verification
docs/evidence/EXTERNAL-E2E/discovery.json; docs/evidence/EXTERNAL-E2E/discovery.md; docs/evidence/EXTERNAL-E2E/cases.csv
