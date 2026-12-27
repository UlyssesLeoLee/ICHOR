# Technical Design: `server/ai/approval/handler.mjs`

Source: `server/ai/approval/handler.mjs`
Source-SHA256: `d3628c3182560f2161a7e615616cf2de5fd91e1f41de57867306da3464d233be`
Design authority: `docs/68-ATS408-APPROVAL-LOOP.md`

## Responsibility

ATS-408 真實 HTTP 路由、1MB body 上限、結構化錯誤碼與 500 脫敏。

## Verification

tests/ats408-approval.test.mjs; tests/ats408-approval-it.test.mjs; tests/ats408-mutation.test.mjs
