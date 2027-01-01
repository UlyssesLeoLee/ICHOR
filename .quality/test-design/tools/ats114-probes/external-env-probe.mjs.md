# Test Strategy: `tools/ats114-probes/external-env-probe.mjs`

Source: `tools/ats114-probes/external-env-probe.mjs`
Source-SHA256: `c3fd305294bfc3846981e2da68cf83624f00623aa40ce544b97cb8bd2938eaba`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
本机离线/伪造授权负控、真实 Runner 元数据与授权原文 SHA-256 绑定、离线 DNS/TCP 与同子网跨协议栈访问拒绝、realNameSignatures=0 诚实边界。

## Verification
docs/evidence/ATS-114/st-013-physical-offline.json; docs/evidence/ATS-114/st-014-lan-peer.json; docs/evidence/ATS-114/negative-control-st013.json
