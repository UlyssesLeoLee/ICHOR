# Technical Design: `src-tauri/tauri.conf.json`

Source: `src-tauri/tauri.conf.json`
Source-SHA256: `34c095767823a2c6d96b0009575b430c7efb6f4534543792a69088e8653ea0e3`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §2

## Responsibility

Tauri 2 壳配置：frontendDist=apps/studio/desktop，CSP 仅允许自源与本地 Bridge 回环端口。

## Verification

tests/control-plane.test.mjs
