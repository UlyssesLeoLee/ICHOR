# Test Strategy: `tools/external-e2e/register.mjs`

Source: `tools/external-e2e/register.mjs`
Source-SHA256: `71326b9f1d6bfa7bf70af8ec730d7fe22788fefc57899e29d0e1e43e121d64d1`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
目录册摘要校验、dry-run、写前备份、按 UID 幂等覆盖；不执行外部项目代码、非实名签字、非 PASS。

## Verification
docs/evidence/EXTERNAL-E2E/registration.json; docs/evidence/EXTERNAL-E2E/registration.md
