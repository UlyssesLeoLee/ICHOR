# Test Design: `docs/evidence/ATS-302/probe-wdio-service.json`

Source: `docs/evidence/ATS-302/probe-wdio-service.json`
Source-SHA256: `d0f663090140dd207e41ade9171f6c8256f24c068b8b3174314ae16820fe818c`
Design authority: docs/78-ATS302-WDIO-TAURI-ADAPTER.md; docs/79-ATS311-TRACE-LOCATOR.md

## Test Strategy

真实工具链版本兼容、真实 trace 精确行/列、负控（缺失二进制/路径穿越/歧义/AI 身份/禁用动作）与证据守卫。

## Verification

tools/ats302-probes/probe-wdio-service.mjs
