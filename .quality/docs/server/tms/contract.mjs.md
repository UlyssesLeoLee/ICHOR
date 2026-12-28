# Technical Design: `server/tms/contract.mjs`

Source: `server/tms/contract.mjs`
Source-SHA256: `c85f37aed31925e7fd813be36272fd89ee30ff228dda0db11387ad57d6316599`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §1

## Responsibility

ai-test-tms/v1 冻结词表、错误码与禁用自动动作清单；仅常量，无运行时副作用。

## Verification

tests/tms-core.test.mjs; tests/tms-it.test.mjs
