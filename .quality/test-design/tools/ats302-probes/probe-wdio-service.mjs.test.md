# Test Design: `tools/ats302-probes/probe-wdio-service.mjs`

Source: `tools/ats302-probes/probe-wdio-service.mjs`
Source-SHA256: `03bcea8900001c444ccffc299bf9f97aecb848bbd08909365c79515c29215c03`
Design authority: docs/78-ATS302-WDIO-TAURI-ADAPTER.md; docs/79-ATS311-TRACE-LOCATOR.md

## Test Strategy

真实工具链版本兼容、真实 trace 精确行/列、负控（缺失二进制/路径穿越/歧义/AI 身份/禁用动作）与证据守卫。

## Verification

docs/evidence/ATS-302/01-probe-wdio-service.log
