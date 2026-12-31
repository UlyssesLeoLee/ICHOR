# Test Design: `server/tms/handler.mjs`

Source: `server/tms/handler.mjs`
Source-SHA256: `5c5ffc99e89eca40568522593815612062379f4ca599eb84fe3a3d0b64eda2fc`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §2

## Test Strategy

真 Bridge IT 验证 token 闸门、全接口往返、禁用动作 403 与外来路由不被遮蔽。

## Verification

tests/tms-it.test.mjs
