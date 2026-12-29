# Test Design: `docs/79-ATS311-TRACE-LOCATOR.md`

Source: `docs/79-ATS311-TRACE-LOCATOR.md`
Source-SHA256: `f66f56ddb3b99f9b3fb270c36b9b9b0c47027f7e6e74c9aa8d2f534846563380`
Design authority: docs/78-ATS302-WDIO-TAURI-ADAPTER.md; docs/79-ATS311-TRACE-LOCATOR.md

## Test Strategy

真实工具链版本兼容、真实 trace 精确行/列、负控（缺失二进制/路径穿越/歧义/AI 身份/禁用动作）与证据守卫。

## Verification

tools/ats311-probes/probe-trace-locator.mjs; docs/evidence/ATS-311/
