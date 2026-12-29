# Test Design: `docs/evidence/ATS-302/01-probe-wdio-service.log`

Source: `docs/evidence/ATS-302/01-probe-wdio-service.log`
Source-SHA256: `9d4c9bc5c145e5b523d76bcb0169afd580d4f48048f032f78d47713a0128882c`
Design authority: docs/78-ATS302-WDIO-TAURI-ADAPTER.md; docs/79-ATS311-TRACE-LOCATOR.md

## Test Strategy

真实工具链版本兼容、真实 trace 精确行/列、负控（缺失二进制/路径穿越/歧义/AI 身份/禁用动作）与证据守卫。

## Verification

tests/ats302-wdio-adapter.test.mjs
