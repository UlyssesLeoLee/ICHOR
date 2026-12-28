# Technical Design: `server/ai/isolation/handler.mjs`

Source: `server/ai/isolation/handler.mjs`
Source-SHA256: `622c97c3545ffaee28c757307376bd92e4285d9992087aceea7ded6f6ae34f9b`
Design authority: `docs/70-ATS415-ISOLATION-POLICY.md` §3.6

## Responsibility

ATS-415 HTTP 路由、注入 probe/runners、1MB body 上限与结构化脱敏错误；bypass/force-local 恒 403。

## Verification

tests/ats415-isolation.test.mjs; tests/ats415-isolation-it.test.mjs; tests/ats415-mutation.test.mjs
