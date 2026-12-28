# Technical Design: `server/ai/adversarial-st/evaluate.mjs`

Source: `server/ai/adversarial-st/evaluate.mjs`
Source-SHA256: `97c61a39e6033db03080f56447c148ca3936d1725d0172a4afc22bdac5bd8be2`
Design authority: `docs/70-ATS417-ADVERSARIAL-ST.md` §2.2 / §2.3

## Responsibility

`evaluateScenario` 确定性三态判定（缺字段/断言不足/无证据引用即 `blocked`，绝不自动 pass；
与安全期望相反即 `fail`）与 `buildAdversarialReport` 严格发布条件、gaps 与覆盖结果的可复算 digest。

## Verification

tests/ats417-adversarial.test.mjs; tests/ats417-mutation.test.mjs

## Change Notes

设计先行登记（ATS-417 泳道 B）。实现后补齐 `Source-SHA256`。
