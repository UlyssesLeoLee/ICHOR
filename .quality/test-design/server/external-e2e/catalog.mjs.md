# Test Strategy: `server/external-e2e/catalog.mjs`

Source: `server/external-e2e/catalog.mjs`
Source-SHA256: `30f40adfd0187ba16980e62ff49d2677e2420e77effd728a93b50bba93e9742f`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
只读元数据与 SHA-256，不嵌入外部源码；NOT_EXECUTED/readOnly/evidenceEligible=false/realNameSignatures=0 硬边界。

## Verification
tests/external-e2e-catalog.test.mjs; docs/evidence/EXTERNAL-E2E/discovery.json
