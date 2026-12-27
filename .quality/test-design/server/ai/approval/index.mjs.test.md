# Test Design: `server/ai/approval/index.mjs`

Source: `server/ai/approval/index.mjs`
Source-SHA256: `a035726b8da70e5b42c4526a6dc752f83aafd5f7769496d524ee5d40cd493f10`
Design authority: `docs/68-ATS408-APPROVAL-LOOP.md` §5

## Test Strategy

Exports verified by UT/IT/negative-control suites importing server/ai/approval/index.mjs.

## Verification

tests/ats408-approval.test.mjs; tools/ats408-probes/probe-approval-loop.mjs
