# Test Design: `server/ai/assertion-guard/analyze.mjs`

Source: `server/ai/assertion-guard/analyze.mjs`
Source-SHA256: `00e171f72d9e4e8817d7de6a485a3c62d1cdbcc7e79101f57c6a463c29bac5e3`
Design authority: `docs/69-ATS416-ASSERTION-GUARD.md §4`

## Test Strategy

干净 diff 与各弱化类别（删 expect、宽松匹配、跳过/fixme/only、expect.soft、超时放宽、吞错/日志替代）的 UT、真实全链 IT 与 M1–M6/M10 注入负控；digest 复算与深冻结断言。

## Verification

tests/ats416-assertion-guard.test.mjs; tests/ats416-assertion-guard-it.test.mjs; tests/ats416-mutation.test.mjs; tools/ats416-probes/probe-assertion-guard.mjs
