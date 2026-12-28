# Test Design: `server/ai/adversarial-st/index.mjs`

Source: `server/ai/adversarial-st/index.mjs`
Source-SHA256: `289d9afddbfa301b97a93153a8c56dc000539217561696bc1fcd6522fad5a81b`
Design authority: `docs/70-ATS417-ADVERSARIAL-ST.md` §2

## Test Strategy

导出面完整性、深冻结与仅依赖 `node:crypto` 的静态守护；由 UT 与静态守护共同验证。

## Verification

tests/ats417-adversarial.test.mjs; tools/ats417-probes/no-auto-release.mjs

## Change Notes

设计先行登记（ATS-417 泳道 B）。实现后补齐 `Source-SHA256`。
