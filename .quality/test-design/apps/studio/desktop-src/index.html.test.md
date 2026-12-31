# Test Design: `apps/studio/desktop-src/index.html`

Source: `apps/studio/desktop-src/index.html`
Source-SHA256: `84644b5cbd36f6560bd168035589f521b0c5c495a10a23184e3f2f9b2a16abcd`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §1–§2

## Test Strategy

UT-CP-029 验证不含 Tauri 前端 API；浏览器端到端验证 DOM 结构与真实 TMS 数据联动。

## Verification

tests/control-plane.test.mjs; tests/tms-it.test.mjs
