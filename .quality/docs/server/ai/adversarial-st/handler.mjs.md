# Technical Design: `server/ai/adversarial-st/handler.mjs`

Source: `server/ai/adversarial-st/handler.mjs`
Source-SHA256: `PENDING (design-first; synced on implementation commit)`
Design authority: `docs/70-ATS417-ADVERSARIAL-ST.md` §2.4

## Responsibility

`createAdversarialStHandler()`：contract/scenarios/evaluate/release 真实 HTTP 路由，
非本族路径返回 false，1MB body 上限，400/403/404/405/500 结构化脱敏；release 恒 403。

## Verification

tests/ats417-adversarial.test.mjs; tests/ats417-mutation.test.mjs

## Change Notes

设计先行登记（ATS-417 泳道 B）。实现后补齐 `Source-SHA256`。
