# Test Design: `examples/wdio-tauri/specs/smoke.spec.mjs`

Source: `examples/wdio-tauri/specs/smoke.spec.mjs`
Source-SHA256: `c4a48b3e2b2acbe5455eb33fb57bd3cd167fa003b2c7fd4d141ad1eb6a1d150f`
Design authority: docs/78-ATS302-WDIO-TAURI-ADAPTER.md; docs/79-ATS311-TRACE-LOCATOR.md

## Test Strategy

真实工具链版本兼容、真实 trace 精确行/列、负控（缺失二进制/路径穿越/歧义/AI 身份/禁用动作）与证据守卫。

## Verification

tools/ats302-probes/probe-wdio-service.mjs
