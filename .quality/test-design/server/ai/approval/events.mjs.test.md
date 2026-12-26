# Test Design: `server/ai/approval/events.mjs`

Source: `server/ai/approval/events.mjs`
Source-SHA256: `427e5762cc42afb924993edf6adfdc47f825e727c367070d37beaa6d8b1b2402`
Design authority: `docs/68-ATS408-APPROVAL-LOOP.md` §5

## Test Strategy

Zero-dependency node --test UT for eventDigest/replayEvents tampering plus injected-defect negative controls M5/M6 in temporary copies.

## Verification

tests/ats408-approval.test.mjs; tests/ats408-mutation.test.mjs
