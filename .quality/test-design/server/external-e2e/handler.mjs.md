# Test Strategy: `server/external-e2e/handler.mjs`

Source: `server/external-e2e/handler.mjs`
Source-SHA256: `2ebbf9438d85096f1f48b1f641a3fd03628c21e5f6147704cee3e9eee19f4c2f`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
非 GET 返回 405；摘要损坏返回 409；非本家族路径返回 false；不打开或执行外部项目代码。

## Verification
docs/evidence/EXTERNAL-E2E/discovery.json; docs/evidence/EXTERNAL-E2E/registration.json
