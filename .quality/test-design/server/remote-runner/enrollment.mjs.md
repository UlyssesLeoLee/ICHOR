# Test Strategy: `server/remote-runner/enrollment.mjs`

Source: `server/remote-runner/enrollment.mjs`
Source-SHA256: `f3967708292b557ebdc9c4d2a78cf240a9668bcec4d5c7d1e8eff37383e75da4`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
挑战签名、租户绑定、重放/篡改/时钟偏移拒绝、心跳超时与回收、人工吊销。

## Verification
tests/ats503-enrollment.test.mjs; tools/ats503-probes/enrollment-reconnect.mjs
