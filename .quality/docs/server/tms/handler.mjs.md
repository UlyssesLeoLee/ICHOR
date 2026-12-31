# Technical Design: `server/tms/handler.mjs`

Source: `server/tms/handler.mjs`
Source-SHA256: `5c5ffc99e89eca40568522593815612062379f4ca599eb84fe3a3d0b64eda2fc`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §2

## Responsibility

HTTP 处理器：挂载在会话 token 闸门后，负责 /api/tms/* 分派、人工 actor 校验与禁用自动动作恒 403；外来路径返回 false。

## Verification

tests/tms-it.test.mjs
