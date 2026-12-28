# Test Design: `server/ai/isolation/model.mjs`

Source: `server/ai/isolation/model.mjs`
Source-SHA256: `0425bd870148dfcca59fb1b2fd62129ab6a682f858ee361f3a14cd248391480b`
Design authority: `docs/70-ATS415-ISOLATION-POLICY.md` §4

## Test Strategy

Deterministic UT + real host read-only capability probe IT with injected runner executing controlled commands in `os.tmpdir()`; injected-defect negative controls M1–M8 in temporary LF-normalized copies checking red/green pairs.

## Verification

tests/ats415-isolation.test.mjs; tests/ats415-isolation-it.test.mjs; tests/ats415-mutation.test.mjs
