# Technical Design: `server/ai/adversarial-st/index.mjs`

Source: `server/ai/adversarial-st/index.mjs`
Source-SHA256: `PENDING (design-first; synced on implementation commit)`
Design authority: `docs/70-ATS417-ADVERSARIAL-ST.md` §2

## Responsibility

统一导出 ATS-417 契约常量、错误码、冻结场景矩阵、判定/报告原语与 HTTP handler。

## Verification

tests/ats417-adversarial.test.mjs; tests/ats417-mutation.test.mjs

## Change Notes

设计先行登记（ATS-417 泳道 B）。实现后补齐 `Source-SHA256`。
