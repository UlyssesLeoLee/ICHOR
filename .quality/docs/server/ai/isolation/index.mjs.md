# Technical Design: `server/ai/isolation/index.mjs`

Source: `server/ai/isolation/index.mjs`
Source-SHA256: `a135890f4a197468e2731b8530af2671fcdee34f4fcc9c14695f00e7de63d1b8`
Design authority: `docs/70-ATS415-ISOLATION-POLICY.md` §2

## Responsibility

ATS-415 统一入口（barrel re-export），供集成者在会话闸门后挂载 handler。

## Verification

tests/ats415-isolation.test.mjs; tools/ats415-probes/probe-isolation.mjs
