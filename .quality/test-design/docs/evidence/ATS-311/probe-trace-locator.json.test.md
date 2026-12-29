# Test Design: `docs/evidence/ATS-311/probe-trace-locator.json`

Source: `docs/evidence/ATS-311/probe-trace-locator.json`
Source-SHA256: `1de457717cf6afd90355e13fcf8b99b9a6b86daf07c50362a32cdc4546d34730`
Design authority: docs/78-ATS302-WDIO-TAURI-ADAPTER.md; docs/79-ATS311-TRACE-LOCATOR.md

## Test Strategy

真实工具链版本兼容、真实 trace 精确行/列、负控（缺失二进制/路径穿越/歧义/AI 身份/禁用动作）与证据守卫。

## Verification

tools/ats311-probes/probe-trace-locator.mjs
