# Test Design: `docs/evidence/ATS-311/ut.log`

Source: `docs/evidence/ATS-311/ut.log`
Source-SHA256: `c857287bddb430f5fa8ef13fbba84f03e4dfe58415722036a09c7ff432428b5e`
Design authority: docs/78-ATS302-WDIO-TAURI-ADAPTER.md; docs/79-ATS311-TRACE-LOCATOR.md

## Test Strategy

真实工具链版本兼容、真实 trace 精确行/列、负控（缺失二进制/路径穿越/歧义/AI 身份/禁用动作）与证据守卫。

## Verification

tests/ats311-trace-locator.test.mjs
