# Technical Design: `server/ai/assertion-guard/contract.mjs`

Source: `server/ai/assertion-guard/contract.mjs`
Source-SHA256: `c2156bdbcf0e874e9ede4d618b2aa93f8fd248940b186755f4dfcda461714e86`
Design authority: `docs/69-ATS416-ASSERTION-GUARD.md §2`

## Responsibility

ATS-416 `ai-assertion-guard/v1` 契约常量、集中错误码、规范 JSON、SHA-256、深冻结、安全相对路径与证据引用形态校验、`describeAssertionGuardContract()`。

## Verification

tests/ats416-assertion-guard.test.mjs; tests/ats416-mutation.test.mjs
