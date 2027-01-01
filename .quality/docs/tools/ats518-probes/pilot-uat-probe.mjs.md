# Technical Design: `tools/ats518-probes/pilot-uat-probe.mjs`

Source: `tools/ats518-probes/pilot-uat-probe.mjs`
Source-SHA256: `24d4268dae2d89d310c2981a968cb3851540493c62180da0fa0c5f874d219db3`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
ai-pilot-uat/external-runner/v1：项目所有者授权外部 Runner 试点 UAT 真实产品流程探针（导入/受控编辑/运行/证据/Chromium UI/RBAC 审计/升级回滚）。

## Verification
docs/evidence/ATS-518/negative-control-pilot-uat.json; docs/evidence/ATS-518/pilot-uat-ubuntu-latest.json; docs/evidence/ATS-518/pilot-uat-macos-latest.json; docs/evidence/ATS-518/pilot-uat-windows-latest.json
