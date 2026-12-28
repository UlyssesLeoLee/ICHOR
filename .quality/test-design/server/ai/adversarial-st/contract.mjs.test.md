# Test Design: `server/ai/adversarial-st/contract.mjs`

Source: `server/ai/adversarial-st/contract.mjs`
Source-SHA256: `598c57435371e0174cda881de9890583c587741967b571554719d180a46e6cc5`
Design authority: `docs/70-ATS417-ADVERSARIAL-ST.md` §2

## Test Strategy

契约版本与错误码集中校验，`describeAdversarialStContract()` 与 `canonicalJson`/`sha256Hex`
确定性及无绝对路径校验；负控 M7/M8/M9/M10 在 `os.tmpdir()` 临时副本注入缺陷。

## Verification

tests/ats417-adversarial.test.mjs; tests/ats417-mutation.test.mjs

## Change Notes

设计先行登记（ATS-417 泳道 B）。实现后补齐 `Source-SHA256`。
