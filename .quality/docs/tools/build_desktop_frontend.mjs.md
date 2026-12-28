# Technical Design: `tools/build_desktop_frontend.mjs`

Source: `tools/build_desktop_frontend.mjs`
Source-SHA256: `1772442a475e56fb5f703c0d1f69c90f890a4112d7bdbcd84dd777834cee2138`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §2

## Responsibility

幂等组装桌面前端产物 apps/studio/desktop/（复制壳文件、共享 ES 模块与本地 Three.js 构建）。

## Verification

src-tauri/tauri.conf.json
