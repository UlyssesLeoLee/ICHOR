# Technical Design: `src-tauri/tauri.conf.json`

Source: `src-tauri/tauri.conf.json`
Source-SHA256: `b8dd7f943cbc0e12603f51ab559cbf86bbf6cd4a2498ebc2111f05b923523a3c`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §2

## Responsibility

Tauri 2 壳配置：frontendDist=apps/studio/desktop，CSP 仅允许自源与本地 Bridge 回环端口。

## Verification

tests/control-plane.test.mjs
