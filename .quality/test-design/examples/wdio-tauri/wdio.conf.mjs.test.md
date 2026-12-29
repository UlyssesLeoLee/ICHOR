# Test Design: `examples/wdio-tauri/wdio.conf.mjs`

Source: `examples/wdio-tauri/wdio.conf.mjs`
Source-SHA256: `e26f29d02ecc2b86320558d1a1da7098a4c09c2605a7d75c55abaf2649d8d6d6`
Design authority: docs/78-ATS302-WDIO-TAURI-ADAPTER.md; docs/79-ATS311-TRACE-LOCATOR.md

## Test Strategy

真实工具链版本兼容、真实 trace 精确行/列、负控（缺失二进制/路径穿越/歧义/AI 身份/禁用动作）与证据守卫。

## Verification

tools/ats302-probes/probe-wdio-service.mjs
