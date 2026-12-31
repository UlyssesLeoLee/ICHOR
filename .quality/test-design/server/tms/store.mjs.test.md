# Test Design: `server/tms/store.mjs`

Source: `server/tms/store.mjs`
Source-SHA256: `17d8405d7837552985dcd353757af3c89d149bf8b7db5a211b7719f603e6d7b1`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §2

## Test Strategy

真 Bridge IT 在隔离 ATS_DATA_DIR 下验证持久化、导入导出与篡改状态拒绝（TMS_DIGEST_MISMATCH）。

## Verification

tests/tms-it.test.mjs
