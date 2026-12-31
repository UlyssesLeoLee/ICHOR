# Technical Design: `tests/mocks/index.mjs`

Source: `tests/mocks/index.mjs`
Source-SHA256: `fc946936bf62ad70da1f10f41734249cf3b3f9b9e4eaf05e6dbbbd9c771d41d2`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
ai-test-mock-framework/v1 统一出口，集中导出契约、故障、工厂与夹具。

## Verification
tools/mock-framework-probe.mjs; tests/mock-framework.test.mjs
