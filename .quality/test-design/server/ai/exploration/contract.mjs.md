# Test Strategy: `server/ai/exploration/contract.mjs`

Source: `server/ai/exploration/contract.mjs`
Source-SHA256: `101707ef66b4648fac414541d19254ddbfad33c917fb01c281306902e91f69e2`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
范围越界/禁用自动动作过滤、预算停止、人工确认令牌、绝不自动更新基线。

## Verification
tests/ats514-exploration.test.mjs; tools/ats514-probes/exploration-poc.mjs
