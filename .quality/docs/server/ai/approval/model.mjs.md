# Technical Design: `server/ai/approval/model.mjs`

Source: `server/ai/approval/model.mjs`
Source-SHA256: `32da23d7ea7d01f488a67011ac2cc2ace4230962c73e947a2a92d0ddd6b49e1d`
Design authority: `docs/68-ATS408-APPROVAL-LOOP.md`

## Responsibility

ATS-408 人工審批狀態機、注入式步驟執行事件與恆拒自動落地入口。

## Verification

tests/ats408-approval.test.mjs; tests/ats408-approval-it.test.mjs; tests/ats408-mutation.test.mjs
