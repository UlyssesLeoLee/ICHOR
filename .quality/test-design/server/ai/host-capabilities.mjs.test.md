# Test Design: `server/ai/host-capabilities.mjs`

Source: `server/ai/host-capabilities.mjs`
Source-SHA256: `1a380602313b61eae7af9e9a6322b3cf11cbab56db367547a3aca98fe5c35110`
Design authority: `docs/70-ATS415-ISOLATION-POLICY.md`

## Test Strategy

Read-only filesystem capability check; verified via server-copy boot (ATS-211 M3a), isolation IT, static guard and real Bridge wiring regression.

## Verification

tests/ats415-isolation-it.test.mjs; tests/ats211-mutation.test.mjs; tests/w8-integration-routes.test.mjs
