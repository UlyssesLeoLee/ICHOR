# Technical Design: `server/external-e2e/catalog.mjs`

Source: `server/external-e2e/catalog.mjs`
Source-SHA256: `1f1b4c2deffe8244fb11565ce9ac200bbbe76a53e110f48eb6fd88e332612220`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
ai-external-e2e-catalog/v1 纯核心：本机外部项目 E2E 资产稳定 UID、去重分类、框架分类、命令模板、TMS cases-csv 生成与目录册摘要校验。

## Verification
tests/external-e2e-catalog.test.mjs; docs/evidence/EXTERNAL-E2E/discovery.json
