# Technical Design: `server/ai/isolation/contract.mjs`

Source: `server/ai/isolation/contract.mjs`
Source-SHA256: `07bfdf9c3f075474aa992485a313bc740a0d9cc038777ed0add1330a5e147fe8`
Design authority: `docs/70-ATS415-ISOLATION-POLICY.md` §2, §3.1

## Responsibility

ATS-415 `ai-isolation-policy/v1` 契约常量、错误码、规范化 JSON、SHA-256、绝对路径脱敏与证据引用校验；仅依赖 `node:crypto`。

## Verification

tests/ats415-isolation.test.mjs; tests/ats415-mutation.test.mjs; tools/ats415-probes/probe-isolation.mjs
