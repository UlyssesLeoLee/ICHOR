# Test Strategy: `server/remote-runner/agent.mjs`

Source: `server/remote-runner/agent.mjs`
Source-SHA256: `2ed06a6c7a6fd5a4dc7b329870c7230ce951ed809bf57ca1bc5e7d8fd2384436`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
真本机 HTTP 注册→派发→签名作业→断连→重连→结果回填 7/7 探针。

## Verification
tools/ats503-probes/enrollment-reconnect.mjs
