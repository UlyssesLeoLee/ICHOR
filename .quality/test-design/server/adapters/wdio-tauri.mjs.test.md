# Test Design: `server/adapters/wdio-tauri.mjs`

Source: `server/adapters/wdio-tauri.mjs`
Source-SHA256: `f69d742cdf2aec76ee72283e834773d4fdc95e2a0de95bfcf8fa58a6043cc8a5`
Design authority: docs/78-ATS302-WDIO-TAURI-ADAPTER.md; docs/79-ATS311-TRACE-LOCATOR.md

## Test Strategy

真实工具链版本兼容、真实 trace 精确行/列、负控（缺失二进制/路径穿越/歧义/AI 身份/禁用动作）与证据守卫。

## Verification

tests/ats302-wdio-adapter.test.mjs
