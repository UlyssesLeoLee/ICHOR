# Test Strategy: `tools/mock-framework-probe.mjs`

Source: `tools/mock-framework-probe.mjs`
Source-SHA256: `2d019127c470d8f58e6bd50c32254bc4d40169808854f00a315bdcb9b9a63cd8`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
单资产 --file 契约校验与完整审计输出 mock-audit.json/.md。

## Verification
docs/evidence/MOCK-FRAMEWORK/mock-audit.json; bash tools/ats301-probes/check-ats301-gate.sh
