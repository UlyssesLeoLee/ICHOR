# Technical Design: `server/tms/store.mjs`

Source: `server/tms/store.mjs`
Source-SHA256: `17d8405d7837552985dcd353757af3c89d149bf8b7db5a211b7719f603e6d7b1`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §2

## Responsibility

本地优先持久化：<ATS_DATA_DIR>/tms/state.json 原子写入 + audit.jsonl 镜像，load 时复演审计链并拒修篡改。

## Verification

tests/tms-it.test.mjs
