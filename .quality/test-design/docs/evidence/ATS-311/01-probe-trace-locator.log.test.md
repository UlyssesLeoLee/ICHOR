# Test Design: `docs/evidence/ATS-311/01-probe-trace-locator.log`

Source: `docs/evidence/ATS-311/01-probe-trace-locator.log`
Source-SHA256: `548451a8e972d43ce2921aa8489c411edd5e40e62cc03c553cc56b2c947f2543`
Design authority: docs/78-ATS302-WDIO-TAURI-ADAPTER.md; docs/79-ATS311-TRACE-LOCATOR.md

## Test Strategy

真实工具链版本兼容、真实 trace 精确行/列、负控（缺失二进制/路径穿越/歧义/AI 身份/禁用动作）与证据守卫。

## Verification

tools/ats311-probes/probe-trace-locator.mjs
