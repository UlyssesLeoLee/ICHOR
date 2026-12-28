# Test Design: `server/ai/isolation/contract.mjs`

Source: `server/ai/isolation/contract.mjs`
Source-SHA256: `07bfdf9c3f075474aa992485a313bc740a0d9cc038777ed0add1330a5e147fe8`
Design authority: `docs/70-ATS415-ISOLATION-POLICY.md` §4

## Test Strategy

Zero-dependency node --test UT for contract constants, canonicalJson/SHA-256 determinism, absolute-path redaction (drive/UNC/POSIX, excluding `/api/` routes and URLs), evidence ref validation and contract description safety; injected-defect negative control M9/M10 in temporary LF-normalized copies.

## Verification

tests/ats415-isolation.test.mjs; tests/ats415-mutation.test.mjs; tools/ats415-probes/probe-isolation.mjs
