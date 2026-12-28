# Test Design: `server/ai/quality-gate/contract.mjs`

Source: `server/ai/quality-gate/contract.mjs`
Source-SHA256: `0ac5ecf40bca8bdced5b246c35871c729a3cf97ccbb2a6ad5fd3b84432d53b25`
Design authority: `docs/69-ATS409-QUALITY-GATE.md` §3

## Test Strategy

Zero-dependency `node --test` assertions on constant order, centralized error codes, canonicalJson
recomputation and sanitized contract description; injected-defect negative control M1 in a temporary copy.

## Verification

tests/ats409-quality-gate.test.mjs; tests/ats409-mutation.test.mjs
