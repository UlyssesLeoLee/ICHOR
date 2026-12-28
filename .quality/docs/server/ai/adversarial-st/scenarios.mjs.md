# Technical Design: `server/ai/adversarial-st/scenarios.mjs`

Source: `server/ai/adversarial-st/scenarios.mjs`
Source-SHA256: `8e38ac0ca317c60ae39dce971edbc8f6f4fe1859df973b68bb3b0dc5feb43df9`
Design authority: `docs/70-ATS417-ADVERSARIAL-ST.md` §3

## Responsibility

冻结的 27 项真实已知问题场景矩阵 `ADVERSARIAL_SCENARIOS`（覆盖 ATS-405/406/407/408/409/416/415/205），
每项带 `id, family, wbsRef, rtmRef, title, expected, negativeControl` 及 RTM 期望行构造。

## Verification

tests/ats417-adversarial.test.mjs; tests/ats417-mutation.test.mjs

## Change Notes

设计先行登记（ATS-417 泳道 B）。实现后补齐 `Source-SHA256`。
