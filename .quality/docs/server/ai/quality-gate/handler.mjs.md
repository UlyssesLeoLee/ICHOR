# Technical Design: `server/ai/quality-gate/handler.mjs`

Source: `server/ai/quality-gate/handler.mjs`
Source-SHA256: `3c626900b49f7b5ab700d2419956748ee04dcd43831270dc27c7f46b5f5b38d4`
Design authority: `docs/69-ATS409-QUALITY-GATE.md`

## Responsibility

ATS-409 真实 HTTP 路由、预注入 runner 执行、恒 403 强制放行/合入入口、1MB body 上限与结构化脱敏。

## Verification

tests/ats409-quality-gate.test.mjs; tests/ats409-quality-gate-it.test.mjs; tests/ats409-mutation.test.mjs
