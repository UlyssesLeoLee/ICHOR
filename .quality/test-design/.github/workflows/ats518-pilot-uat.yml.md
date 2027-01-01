# Test Strategy: `.github/workflows/ats518-pilot-uat.yml`

Source: `.github/workflows/ats518-pilot-uat.yml`
Source-SHA256: `478b1c43e93a291b00a02f785be4ffd1c8b3d3843852e2fd11dd03b13df65707`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
安装 fixture 依赖与 Chromium 后执行 pilot-uat-probe.mjs；工作流不自宣 PASS，由探针真实检查判定。

## Verification
docs/evidence/ATS-518/pilot-uat-ubuntu-latest.json; docs/evidence/ATS-518/pilot-uat-macos-latest.json; docs/evidence/ATS-518/pilot-uat-windows-latest.json
