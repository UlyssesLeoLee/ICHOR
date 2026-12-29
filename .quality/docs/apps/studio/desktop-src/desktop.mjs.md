# Technical Design: `apps/studio/desktop-src/desktop.mjs`

Source: `apps/studio/desktop-src/desktop.mjs`
Source-SHA256: `866bfa05dde5d75b2ec9ddafdd5d25543d021ecd596dc8f28c6b5fb26e27a2f9`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §2

## Responsibility

零 npm 依赖桌面前端逻辑：从普通全局 __ATS_BRIDGE_PORT__ 读取握手端口，调用 /api/tms/* 完成用例同步、计划、导入与缺陷登记。

## Verification

tests/control-plane.test.mjs; tests/tms-it.test.mjs
