# Test Design: `apps/studio/desktop-src/desktop.mjs`

Source: `apps/studio/desktop-src/desktop.mjs`
Source-SHA256: `0a9e9fcebaffef8ea6e0210faca820a355be0b7a0cd835c94deef4511e6f3b49`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §2

## Test Strategy

UT-CP-029 验证无 @tauri-apps/__TAURI__；浏览器驱动完成 Git 用例同步、JUnit 摄入与缺陷登记全链路。

## Verification

tests/control-plane.test.mjs; tests/tms-it.test.mjs
