# Test Design: `docs/evidence/ATS-302/01-probe-wdio-service.log`

Source: `docs/evidence/ATS-302/01-probe-wdio-service.log`
Source-SHA256: `165cd96f63a27a81f1a324bacf04be92d811092f20106e2e18a3a8252661530e`
Design authority: docs/78-ATS302-WDIO-TAURI-ADAPTER.md; docs/79-ATS311-TRACE-LOCATOR.md

## Test Strategy

真实工具链版本兼容、真实 trace 精确行/列、负控（缺失二进制/路径穿越/歧义/AI 身份/禁用动作）与证据守卫。

## Verification

tests/ats302-wdio-adapter.test.mjs
