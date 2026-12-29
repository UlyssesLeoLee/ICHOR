# Test Design: `docs/evidence/ATS-302/ut.log`

Source: `docs/evidence/ATS-302/ut.log`
Source-SHA256: `9e3d8f1edc2ed740545c5a3b026d16d1b714cbb38c788eed7609ccfefaa6b1dd`
Design authority: docs/78-ATS302-WDIO-TAURI-ADAPTER.md; docs/79-ATS311-TRACE-LOCATOR.md

## Test Strategy

真实工具链版本兼容、真实 trace 精确行/列、负控（缺失二进制/路径穿越/歧义/AI 身份/禁用动作）与证据守卫。

## Verification

tests/ats302-wdio-adapter.test.mjs
