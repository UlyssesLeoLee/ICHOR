# Test Design: `server/ai/approval/handler.mjs`

Source: `server/ai/approval/handler.mjs`
Source-SHA256: `d3628c3182560f2161a7e615616cf2de5fd91e1f41de57867306da3464d233be`
Design authority: `docs/68-ATS408-APPROVAL-LOOP.md` §5

## Test Strategy

Zero-dependency node --test UT and real HTTP IT with freePort()/ATS_DATA_DIR/ATS_PORT, plus injected-defect negative controls M9/M11/M12 in temporary copies.

## Verification

tests/ats408-approval.test.mjs; tests/ats408-approval-it.test.mjs; tests/ats408-mutation.test.mjs
