# Technical Design: `apps/studio/desktop-src/desktop.mjs`

Source: `apps/studio/desktop-src/desktop.mjs`
Source-SHA256: `01cc5fcf6212166804f6cedf2f7f8f87a28e5e093e1ec4cab574b05a25f22f0f`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §2

## Responsibility

零 npm 依赖桌面前端逻辑：从普通全局 __ATS_BRIDGE_PORT__ 读取握手端口，调用 /api/tms/* 完成用例同步、计划、导入与缺陷登记。

## Verification

tests/control-plane.test.mjs; tests/tms-it.test.mjs
