# Technical Design: `server/ai/approval/handler.mjs`

Source: `server/ai/approval/handler.mjs`
Source-SHA256: `a947b553705c2bfa473507f0118878f0d2533e7318d3dd141675632ccae98ea7`
Design authority: `docs/68-ATS408-APPROVAL-LOOP.md`

## Responsibility

ATS-408 真實 HTTP 路由、1MB body 上限、結構化錯誤碼與 500 脫敏。

## Verification

tests/ats408-approval.test.mjs; tests/ats408-approval-it.test.mjs; tests/ats408-mutation.test.mjs
