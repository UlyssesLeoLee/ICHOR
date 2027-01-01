# Test Strategy: `server/external-e2e/catalog.mjs`

Source: `server/external-e2e/catalog.mjs`
Source-SHA256: `1f1b4c2deffe8244fb11565ce9ac200bbbe76a53e110f48eb6fd88e332612220`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
只读元数据与 SHA-256，不嵌入外部源码；NOT_EXECUTED/readOnly/evidenceEligible=false/realNameSignatures=0 硬边界。

## Verification
tests/external-e2e-catalog.test.mjs; docs/evidence/EXTERNAL-E2E/discovery.json
