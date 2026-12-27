# Test Design: `server/ai/approval/handler.mjs`

Source: `server/ai/approval/handler.mjs`
Source-SHA256: `a947b553705c2bfa473507f0118878f0d2533e7318d3dd141675632ccae98ea7`
Design authority: `docs/68-ATS408-APPROVAL-LOOP.md` §5

## Test Strategy

Zero-dependency node --test UT and real HTTP IT with freePort()/ATS_DATA_DIR/ATS_PORT, plus injected-defect negative controls M9/M11/M12 in temporary copies.

## Verification

tests/ats408-approval.test.mjs; tests/ats408-approval-it.test.mjs; tests/ats408-mutation.test.mjs
