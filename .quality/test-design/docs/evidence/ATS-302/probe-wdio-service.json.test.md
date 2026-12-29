# Test Design: `docs/evidence/ATS-302/probe-wdio-service.json`

Source: `docs/evidence/ATS-302/probe-wdio-service.json`
Source-SHA256: `b1d26ce9fc23d3a1f615a1614d2f0ef67ad497a8c0111bbd33c25f7e57fe9f8a`
Design authority: docs/78-ATS302-WDIO-TAURI-ADAPTER.md; docs/79-ATS311-TRACE-LOCATOR.md

## Test Strategy

真实工具链版本兼容、真实 trace 精确行/列、负控（缺失二进制/路径穿越/歧义/AI 身份/禁用动作）与证据守卫。

## Verification

tools/ats302-probes/probe-wdio-service.mjs
