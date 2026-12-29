# Technical Design: `server/remote-runner/agent.mjs`

Source: `server/remote-runner/agent.mjs`
Source-SHA256: `2ed06a6c7a6fd5a4dc7b329870c7230ce951ed809bf57ca1bc5e7d8fd2384436`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
ATS-503 Runner Agent 客户端：注入签名 transport，完成注册/心跳/授权作业消费/断线重连。

## Verification
tools/ats503-probes/enrollment-reconnect.mjs
