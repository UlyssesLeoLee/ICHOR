# Test Design: `apps/studio/desktop-src/index.html`

Source: `apps/studio/desktop-src/index.html`
Source-SHA256: `d9d15a34e96102664b7f5abaeaae364b1a875ca22145db1a9c2a03894555d124`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §1–§2

## Test Strategy

UT-CP-029 验证不含 Tauri 前端 API；浏览器端到端验证 DOM 结构与真实 TMS 数据联动。

## Verification

tests/control-plane.test.mjs; tests/tms-it.test.mjs
