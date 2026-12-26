# Test Design: `server/ai/approval/contract.mjs`

Source: `server/ai/approval/contract.mjs`
Source-SHA256: `562fedc728faf1201bbae2053be9c948ef0dfddf335b1c5dc00ab7343aca2c5d`
Design authority: `docs/68-ATS408-APPROVAL-LOOP.md` §5

## Test Strategy

Zero-dependency node --test UT plus injected-defect negative controls M4/M7/M8 in temporary copies; the checked-in source is untouched.

## Verification

tests/ats408-approval.test.mjs; tests/ats408-mutation.test.mjs
