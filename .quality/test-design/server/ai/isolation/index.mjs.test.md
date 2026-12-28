# Test Design: `server/ai/isolation/index.mjs`

Source: `server/ai/isolation/index.mjs`
Source-SHA256: `a135890f4a197468e2731b8530af2671fcdee34f4fcc9c14695f00e7de63d1b8`
Design authority: `docs/70-ATS415-ISOLATION-POLICY.md` §4

## Test Strategy

Barrel export consistency test verifying every contract constant and function is re-exported from the single public entry.

## Verification

tests/ats415-isolation.test.mjs; tools/ats415-probes/probe-isolation.mjs
