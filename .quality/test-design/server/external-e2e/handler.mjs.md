# Test Strategy: `server/external-e2e/handler.mjs`

Source: `server/external-e2e/handler.mjs`
Source-SHA256: `68d69d01dc4dfa94587046165350e7b894f6d735c2fcd4b954bedff1d7dd5358`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
非 GET 返回 405；摘要损坏返回 409；非本家族路径返回 false；不打开或执行外部项目代码。

## Verification
docs/evidence/EXTERNAL-E2E/discovery.json; docs/evidence/EXTERNAL-E2E/registration.json
