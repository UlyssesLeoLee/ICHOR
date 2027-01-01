# Technical Design: `tools/ats518-probes/pilot-uat-probe.mjs`

Source: `tools/ats518-probes/pilot-uat-probe.mjs`
Source-SHA256: `d8b11a35a7493e6fbd4885bd1753f465f21d10ab880027d8e7c8e5def3a05fa8`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
ai-pilot-uat/external-runner/v1：项目所有者授权外部 Runner 试点 UAT 真实产品流程探针（导入/受控编辑/运行/证据/Chromium UI/RBAC 审计/升级回滚）。

## Verification
docs/evidence/ATS-518/negative-control-pilot-uat.json; docs/evidence/ATS-518/pilot-uat-ubuntu-latest.json; docs/evidence/ATS-518/pilot-uat-macos-latest.json; docs/evidence/ATS-518/pilot-uat-windows-latest.json
