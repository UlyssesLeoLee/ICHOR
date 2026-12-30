# Test Strategy: `server/remote-runner/enrollment.mjs`

Source: `server/remote-runner/enrollment.mjs`
Source-SHA256: `558e52a78570a0e5d1721ef2494f4d8d190f140a07d5814e584fc9e5d8678312`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
挑战签名、租户绑定、重放/篡改/时钟偏移拒绝、心跳超时与回收、人工吊销。

## Verification
tests/ats503-enrollment.test.mjs; tools/ats503-probes/enrollment-reconnect.mjs
