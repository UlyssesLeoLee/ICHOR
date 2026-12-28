# Test Design: `server/ai/adversarial-st/evaluate.mjs`

Source: `server/ai/adversarial-st/evaluate.mjs`
Source-SHA256: `97c61a39e6033db03080f56447c148ca3936d1725d0172a4afc22bdac5bd8be2`
Design authority: `docs/70-ATS417-ADVERSARIAL-ST.md` §2.2 / §2.3

## Test Strategy

三态判定（pass/fail/blocked）与缺证据即 blocked、负例判 pass 必红；报告 `releaseAllowed`
严格条件、gaps、RTM 覆盖缺口与 digest 覆盖结果；负控 M1–M7/M10 临时副本红绿成对。

## Verification

tests/ats417-adversarial.test.mjs; tests/ats417-mutation.test.mjs

## Change Notes

设计先行登记（ATS-417 泳道 B）。实现后补齐 `Source-SHA256`。
