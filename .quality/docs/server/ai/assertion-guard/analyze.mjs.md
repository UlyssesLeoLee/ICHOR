# Technical Design: `server/ai/assertion-guard/analyze.mjs`

Source: `server/ai/assertion-guard/analyze.mjs`
Source-SHA256: `00e171f72d9e4e8817d7de6a485a3c62d1cdbcc7e79101f57c6a463c29bac5e3`
Design authority: `docs/69-ATS416-ASSERTION-GUARD.md §3`

## Responsibility

大小写不敏感、空白宽容的断言弱化检测（删断言、宽松匹配、跳过/fixme/only、expect.soft、等待/超时放宽、吞错与日志替代），风险分级、可复算 digest 与深冻结结论。

## Verification

tests/ats416-assertion-guard.test.mjs; tests/ats416-assertion-guard-it.test.mjs; tests/ats416-mutation.test.mjs; tools/ats416-probes/probe-assertion-guard.mjs
