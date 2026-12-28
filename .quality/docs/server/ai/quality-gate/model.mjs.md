# Technical Design: `server/ai/quality-gate/model.mjs`

Source: `server/ai/quality-gate/model.mjs`
Source-SHA256: `8c91192c1af9d07d3c3c24933630bdcc2070ed6fbfb11e1b0d463b36f71c4a37`
Design authority: `docs/69-ATS409-QUALITY-GATE.md`

## Responsibility

ATS-409 门控聚合状态机、ATS-408 审批/ATS-407 reviewDigest 双重绑定、断言守卫前置、注入式 runner
执行、防篡改 check 链重放与恒拒落地入口。

## Verification

tests/ats409-quality-gate.test.mjs; tests/ats409-quality-gate-it.test.mjs; tests/ats409-mutation.test.mjs
