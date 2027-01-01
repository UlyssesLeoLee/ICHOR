# Technical Design: `tools/ats114-probes/external-env-probe.mjs`

Source: `tools/ats114-probes/external-env-probe.mjs`
Source-SHA256: `c3fd305294bfc3846981e2da68cf83624f00623aa40ce544b97cb8bd2938eaba`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
ATS-114 外部授权环境探针（ST-013/014/020）：具名人工 attestation 与项目所有者授权外部 Runner 机器证明两条严格路径，逐项真实环境检查后才输出 PASS。

## Verification
docs/evidence/ATS-114/st-013-physical-offline.json; docs/evidence/ATS-114/st-014-lan-peer.json; docs/evidence/ATS-114/negative-control-st013.json
