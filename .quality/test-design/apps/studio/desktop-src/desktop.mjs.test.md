# Test Design: `apps/studio/desktop-src/desktop.mjs`

Source: `apps/studio/desktop-src/desktop.mjs`
Source-SHA256: `866bfa05dde5d75b2ec9ddafdd5d25543d021ecd596dc8f28c6b5fb26e27a2f9`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §2

## Test Strategy

UT-CP-029 验证无 @tauri-apps/__TAURI__；浏览器驱动完成 Git 用例同步、JUnit 摄入与缺陷登记全链路。

## Verification

tests/control-plane.test.mjs; tests/tms-it.test.mjs
