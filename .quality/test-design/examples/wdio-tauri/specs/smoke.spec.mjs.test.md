# Test Design: `examples/wdio-tauri/specs/smoke.spec.mjs`

Source: `examples/wdio-tauri/specs/smoke.spec.mjs`
Source-SHA256: `85c8b96bd4f12dbe07ce4518d2b972c59981077a096d698835426d5dd5c5b72a`
Design authority: docs/78-ATS302-WDIO-TAURI-ADAPTER.md; docs/79-ATS311-TRACE-LOCATOR.md

## Test Strategy

真实工具链版本兼容、真实 trace 精确行/列、负控（缺失二进制/路径穿越/歧义/AI 身份/禁用动作）与证据守卫。

## Verification

tools/ats302-probes/probe-wdio-service.mjs
