# Test Design: `examples/wdio-tauri/wdio.conf.mjs`

Source: `examples/wdio-tauri/wdio.conf.mjs`
Source-SHA256: `1b2b95676a59896d99bd899e3c8fee8e70fdcf200fe46c8fbcdc45173fb4c66b`
Design authority: docs/78-ATS302-WDIO-TAURI-ADAPTER.md; docs/79-ATS311-TRACE-LOCATOR.md

## Test Strategy

真实工具链版本兼容、真实 trace 精确行/列、负控（缺失二进制/路径穿越/歧义/AI 身份/禁用动作）与证据守卫。

## Verification

tools/ats302-probes/probe-wdio-service.mjs
