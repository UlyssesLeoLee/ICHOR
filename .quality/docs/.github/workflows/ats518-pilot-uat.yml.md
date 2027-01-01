# Technical Design: `.github/workflows/ats518-pilot-uat.yml`

Source: `.github/workflows/ats518-pilot-uat.yml`
Source-SHA256: `478b1c43e93a291b00a02f785be4ffd1c8b3d3843852e2fd11dd03b13df65707`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
GitHub Actions 三 OS（ubuntu/macos/windows）外部授权 Runner 试点 UAT 工作流，上传逐 OS 证据产物。

## Verification
docs/evidence/ATS-518/pilot-uat-ubuntu-latest.json; docs/evidence/ATS-518/pilot-uat-macos-latest.json; docs/evidence/ATS-518/pilot-uat-windows-latest.json
