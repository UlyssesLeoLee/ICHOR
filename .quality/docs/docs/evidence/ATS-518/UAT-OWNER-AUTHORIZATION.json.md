# Technical Design: `docs/evidence/ATS-518/UAT-OWNER-AUTHORIZATION.json`

Source: `docs/evidence/ATS-518/UAT-OWNER-AUTHORIZATION.json`
Source-SHA256: `49d6c97068676ae5f8fd65eb01dcf7f85137b0ca525be3128f5335d3a9db0277`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
ai-pilot-uat-owner-env-authorization/v1：项目所有者会话内授权外部 Runner 执行试点 UAT 的机器证明契约。

## Verification
tools/ats518-probes/pilot-uat-probe.mjs; tools/ats518-probes/uat-readiness.mjs
