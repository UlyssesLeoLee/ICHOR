# Technical Design: `server/external-e2e/handler.mjs`

Source: `server/external-e2e/handler.mjs`
Source-SHA256: `2ebbf9438d85096f1f48b1f641a3fd03628c21e5f6147704cee3e9eee19f4c2f`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
ai-external-e2e-catalog/v1 只读 Bridge HTTP 自分发 handler：GET /api/external-e2e/catalog 与 /api/external-e2e/cases，校验目录册摘要后返回元数据。

## Verification
docs/evidence/EXTERNAL-E2E/discovery.json; docs/evidence/EXTERNAL-E2E/registration.json
