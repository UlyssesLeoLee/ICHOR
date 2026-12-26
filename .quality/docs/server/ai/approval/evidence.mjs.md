# Technical Design: `server/ai/approval/evidence.mjs`

Source: `server/ai/approval/evidence.mjs`
Source-SHA256: `668bc322caca438d3e545c888726ab9ea5138ff9d626188ea2a8e0e4afa1b1b3`
Design authority: `docs/68-ATS408-APPROVAL-LOOP.md`

## Responsibility

ATS-408 證據引用與步驟結果校驗，拒絕絕對路徑、UNC、外部連結與非法載荷。

## Verification

tests/ats408-approval.test.mjs; tests/ats408-mutation.test.mjs
