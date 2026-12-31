# Test Design: `apps/studio/desktop-src/desktop.mjs`

Source: `apps/studio/desktop-src/desktop.mjs`
Source-SHA256: `01cc5fcf6212166804f6cedf2f7f8f87a28e5e093e1ec4cab574b05a25f22f0f`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §2

## Test Strategy

UT-CP-029 验证无 @tauri-apps/__TAURI__；浏览器驱动完成 Git 用例同步、JUnit 摄入与缺陷登记全链路。

## Verification

tests/control-plane.test.mjs; tests/tms-it.test.mjs
