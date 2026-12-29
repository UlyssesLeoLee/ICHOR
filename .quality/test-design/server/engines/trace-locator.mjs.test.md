# Test Design: `server/engines/trace-locator.mjs`

Source: `server/engines/trace-locator.mjs`
Source-SHA256: `69013da97e2571f6a8f560d22ee11cd1ba1af22c5ac320a65e2fbab69355403d`
Design authority: docs/78-ATS302-WDIO-TAURI-ADAPTER.md; docs/79-ATS311-TRACE-LOCATOR.md

## Test Strategy

真实工具链版本兼容、真实 trace 精确行/列、负控（缺失二进制/路径穿越/歧义/AI 身份/禁用动作）与证据守卫。

## Verification

tests/ats311-trace-locator.test.mjs
