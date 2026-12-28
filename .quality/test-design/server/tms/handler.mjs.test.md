# Test Design: `server/tms/handler.mjs`

Source: `server/tms/handler.mjs`
Source-SHA256: `9c331f5314c031c934ab058992fcd4fdbe175f94b468bf076ba39a65d6689f36`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §2

## Test Strategy

真 Bridge IT 验证 token 闸门、全接口往返、禁用动作 403 与外来路由不被遮蔽。

## Verification

tests/tms-it.test.mjs
