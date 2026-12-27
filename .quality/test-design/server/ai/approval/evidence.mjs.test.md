# Test Design: `server/ai/approval/evidence.mjs`

Source: `server/ai/approval/evidence.mjs`
Source-SHA256: `668bc322caca438d3e545c888726ab9ea5138ff9d626188ea2a8e0e4afa1b1b3`
Design authority: `docs/68-ATS408-APPROVAL-LOOP.md` §5

## Test Strategy

Zero-dependency node --test UT covering absolute path, UNC, URL and shape rejection; injected-defect negative controls in temporary copies.

## Verification

tests/ats408-approval.test.mjs; tests/ats408-mutation.test.mjs
