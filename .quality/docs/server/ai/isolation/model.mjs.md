# Technical Design: `server/ai/isolation/model.mjs`

Source: `server/ai/isolation/model.mjs`
Source-SHA256: `0425bd870148dfcca59fb1b2fd62129ab6a682f858ee361f3a14cd248391480b`
Design authority: `docs/70-ATS415-ISOLATION-POLICY.md` §3.2–§3.5

## Responsibility

ATS-415 确定性策略核心：项目可信度分级、隔离执行计划、摘要绑定、注入 runner 执行校验与恒拒旁路；零副作用。

## Verification

tests/ats415-isolation.test.mjs; tests/ats415-isolation-it.test.mjs; tests/ats415-mutation.test.mjs
