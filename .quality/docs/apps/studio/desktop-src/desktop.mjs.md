# Technical Design: `apps/studio/desktop-src/desktop.mjs`

Source: `apps/studio/desktop-src/desktop.mjs`
Source-SHA256: `0a9e9fcebaffef8ea6e0210faca820a355be0b7a0cd835c94deef4511e6f3b49`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §2

## Responsibility

零 npm 依赖桌面前端逻辑：从普通全局 __ATS_BRIDGE_PORT__ 读取握手端口，调用 /api/tms/* 完成用例同步、计划、导入与缺陷登记。

## Verification

tests/control-plane.test.mjs; tests/tms-it.test.mjs
