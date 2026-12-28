# Technical Design: `server/tms/store.mjs`

Source: `server/tms/store.mjs`
Source-SHA256: `5836f1627005377d4155a459aeadf36d6f2154d4ab8f66fa7934cccf75ef0bbc`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §2

## Responsibility

本地优先持久化：<ATS_DATA_DIR>/tms/state.json 原子写入 + audit.jsonl 镜像，load 时复演审计链并拒修篡改。

## Verification

tests/tms-it.test.mjs
