# Technical Design: `server/ai/assertion-guard/analyze.mjs`

Source: `server/ai/assertion-guard/analyze.mjs`
Source-SHA256: `ccda27f2a7b2a4bfc9742a54bb14eb6e68bea471d88ba03d7249c13892344e81`
Design authority: `docs/69-ATS416-ASSERTION-GUARD.md §3`

## Responsibility

大小写不敏感、空白宽容的断言弱化检测（删断言、宽松匹配、跳过/fixme/only、expect.soft、等待/超时放宽、吞错与日志替代），风险分级、可复算 digest 与深冻结结论。

## Verification

tests/ats416-assertion-guard.test.mjs; tests/ats416-assertion-guard-it.test.mjs; tests/ats416-mutation.test.mjs; tools/ats416-probes/probe-assertion-guard.mjs
