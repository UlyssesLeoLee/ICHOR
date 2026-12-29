# Test Design: `docs/evidence/ATS-109/probe-reporter-after-cli.log`

Source: `docs/evidence/ATS-109/probe-reporter-after-cli.log`
Source-SHA256: `b198e14988fd38b57169a12a79516d1ba45925acf50a13d7b3f086558d8bc5af`
Design authority: docs/77-DEV-WBS-2026-12-W12B.md

## Test Strategy

真实 CLI/浏览器条件实测、可复算 SHA-256 清单、故障注入与负控、证据守卫与幂等/顺序无关。

## Verification

tools/ats109-probes/probe-reporter.mjs
