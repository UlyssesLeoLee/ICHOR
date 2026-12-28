# Test Design: `server/ai/adversarial-st/scenarios.mjs`

Source: `server/ai/adversarial-st/scenarios.mjs`
Source-SHA256: `b26b8097be2a0673ce8503c9869ea9c3fc1f5378490b7b6fc7e30de6ce171e61`
Design authority: `docs/70-ATS417-ADVERSARIAL-ST.md` §3

## Test Strategy

断言 `ADVERSARIAL_SCENARIOS` 冻结、数量 >=20 且字段完整（`id, family, wbsRef, rtmRef, title, expected, negativeControl`），
覆盖 ATS-405/406/407/408/409/416/415/205 全部族；负控 M5 把场景数降至 19 必须变红。

## Verification

tests/ats417-adversarial.test.mjs; tests/ats417-mutation.test.mjs

## Change Notes

设计先行登记（ATS-417 泳道 B）。实现后补齐 `Source-SHA256`。
