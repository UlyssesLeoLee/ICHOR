# Technical Design: `docs/evidence/ATS-114/ST-OWNER-AUTHORIZATION.json`

Source: `docs/evidence/ATS-114/ST-OWNER-AUTHORIZATION.json`
Source-SHA256: `4d0d95cce1ab5781391b65d72442c0bc0879b4738a2d4ffdac63274a9f07ef19`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
ai-st-owner-env-authorization/v1：项目所有者会话内授权外部 Runner 证明契约，绑定逐字归档授权原文 SHA-256，realNameSignatures=0。

## Verification
tools/ats114-probes/external-env-probe.mjs; docs/evidence/ATS-114/st-013-physical-offline.json; docs/evidence/ATS-114/st-014-lan-peer.json
