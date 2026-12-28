# Test Design: `server/tms/contract.mjs`

Source: `server/tms/contract.mjs`
Source-SHA256: `c85f37aed31925e7fd813be36272fd89ee30ff228dda0db11387ad57d6316599`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §1

## Test Strategy

契约版本、词表完整性、7 项禁用动作与错误码逐项断言；真 Bridge IT 验证恒 403。

## Verification

tests/tms-core.test.mjs; tests/tms-it.test.mjs
