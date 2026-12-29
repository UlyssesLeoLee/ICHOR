# Technical Design: `server/ai/exploration/contract.mjs`

Source: `server/ai/exploration/contract.mjs`
Source-SHA256: `101707ef66b4648fac414541d19254ddbfad33c917fb01c281306902e91f69e2`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
ATS-514 范围/时间双预算 AI 自主探索纯核心，候选只产出 proposal，须人工署名与确认令牌（ai-exploration-poc/v1）。

## Verification
tests/ats514-exploration.test.mjs; tools/ats514-probes/exploration-poc.mjs
