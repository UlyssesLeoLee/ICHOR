# Technical Design: `server/ai/adversarial-st/contract.mjs`

Source: `server/ai/adversarial-st/contract.mjs`
Source-SHA256: `598c57435371e0174cda881de9890583c587741967b571554719d180a46e6cc5`
Design authority: `docs/70-ATS417-ADVERSARIAL-ST.md` §2

## Responsibility

`ai-adversarial-st/v1` 常量、集中错误码、规范 JSON、SHA-256、深冻结、失败原语、
相对路径安全校验与无绝对路径契约描述；仅依赖 `node:crypto`。

## Verification

tests/ats417-adversarial.test.mjs; tests/ats417-mutation.test.mjs

## Change Notes

设计先行登记（ATS-417 泳道 B）。实现后补齐 `Source-SHA256`。
