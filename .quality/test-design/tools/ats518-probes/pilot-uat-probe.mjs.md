# Test Strategy: `tools/ats518-probes/pilot-uat-probe.mjs`

Source: `tools/ats518-probes/pilot-uat-probe.mjs`
Source-SHA256: `d8b11a35a7493e6fbd4885bd1753f465f21d10ab880027d8e7c8e5def3a05fa8`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
真实 GitHub Actions Runner 元数据与授权原文 SHA-256 绑定；本机负控拒绝；realNameSignatures=0、realPilotUsersParticipated=false。

## Verification
docs/evidence/ATS-518/negative-control-pilot-uat.json; docs/evidence/ATS-518/pilot-uat-ubuntu-latest.json; docs/evidence/ATS-518/pilot-uat-macos-latest.json; docs/evidence/ATS-518/pilot-uat-windows-latest.json
