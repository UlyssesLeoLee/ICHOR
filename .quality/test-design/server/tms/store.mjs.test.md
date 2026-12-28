# Test Design: `server/tms/store.mjs`

Source: `server/tms/store.mjs`
Source-SHA256: `5836f1627005377d4155a459aeadf36d6f2154d4ab8f66fa7934cccf75ef0bbc`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §2

## Test Strategy

真 Bridge IT 在隔离 ATS_DATA_DIR 下验证持久化、导入导出与篡改状态拒绝（TMS_DIGEST_MISMATCH）。

## Verification

tests/tms-it.test.mjs
