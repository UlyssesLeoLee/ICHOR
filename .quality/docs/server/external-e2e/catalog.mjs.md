# Technical Design: `server/external-e2e/catalog.mjs`

Source: `server/external-e2e/catalog.mjs`
Source-SHA256: `30f40adfd0187ba16980e62ff49d2677e2420e77effd728a93b50bba93e9742f`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
ai-external-e2e-catalog/v1 纯核心：本机外部项目 E2E 资产稳定 UID、去重分类、框架分类、命令模板、TMS cases-csv 生成与目录册摘要校验。

## Verification
tests/external-e2e-catalog.test.mjs; docs/evidence/EXTERNAL-E2E/discovery.json
