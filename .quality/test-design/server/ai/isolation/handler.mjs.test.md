# Test Design: `server/ai/isolation/handler.mjs`

Source: `server/ai/isolation/handler.mjs`
Source-SHA256: `e536786b7ffddd10f7f998852f66b6e2261540257506ac6f12c8df8e198bc9bc`
Design authority: `docs/70-ATS415-ISOLATION-POLICY.md` §4

## Test Strategy

Mock req/res UT plus real HTTP IT via `http.createServer` with `freePort()` / `ATS_DATA_DIR` / `ATS_PORT`; verify routes, 400/403/404/405/500 redaction, 1MB body limit and injected-defect negative controls M9/M10.

## Verification

tests/ats415-isolation.test.mjs; tests/ats415-isolation-it.test.mjs; tests/ats415-mutation.test.mjs
