# Technical Design: `server/ai/isolation/handler.mjs`

Source: `server/ai/isolation/handler.mjs`
Source-SHA256: `e536786b7ffddd10f7f998852f66b6e2261540257506ac6f12c8df8e198bc9bc`
Design authority: `docs/70-ATS415-ISOLATION-POLICY.md` §3.6

## Responsibility

ATS-415 HTTP 路由、注入 probe/runners、1MB body 上限与结构化脱敏错误；bypass/force-local 恒 403。

## Verification

tests/ats415-isolation.test.mjs; tests/ats415-isolation-it.test.mjs; tests/ats415-mutation.test.mjs
