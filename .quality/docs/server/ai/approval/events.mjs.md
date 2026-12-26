# Technical Design: `server/ai/approval/events.mjs`

Source: `server/ai/approval/events.mjs`
Source-SHA256: `427e5762cc42afb924993edf6adfdc47f825e727c367070d37beaa6d8b1b2402`
Design authority: `docs/68-ATS408-APPROVAL-LOOP.md`

## Responsibility

ATS-408 防竄改事件鏈、eventDigest 重算、replayEvents 與 session 完整性校驗。

## Verification

tests/ats408-approval.test.mjs; tests/ats408-mutation.test.mjs
