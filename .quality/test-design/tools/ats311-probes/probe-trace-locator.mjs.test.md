# Test Design: `tools/ats311-probes/probe-trace-locator.mjs`

Source: `tools/ats311-probes/probe-trace-locator.mjs`
Source-SHA256: `ecff4dccf6a2a6f7b834446559ef9f66c7dbd5c900ce73636637d6ed14b2d835`
Design authority: docs/78-ATS302-WDIO-TAURI-ADAPTER.md; docs/79-ATS311-TRACE-LOCATOR.md

## Test Strategy

真实工具链版本兼容、真实 trace 精确行/列、负控（缺失二进制/路径穿越/歧义/AI 身份/禁用动作）与证据守卫。

## Verification

docs/evidence/ATS-311/01-probe-trace-locator.log
