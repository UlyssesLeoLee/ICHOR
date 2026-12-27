# Test Design: `server/ai/approval/model.mjs`

Source: `server/ai/approval/model.mjs`
Source-SHA256: `32da23d7ea7d01f488a67011ac2cc2ace4230962c73e947a2a92d0ddd6b49e1d`
Design authority: `docs/68-ATS408-APPROVAL-LOOP.md` §5

## Test Strategy

Zero-dependency node --test UT for deterministic session, full state chain, approval gates and handoff, plus injected-defect negative controls M1–M4/M7–M10 in temporary copies.

## Verification

tests/ats408-approval.test.mjs; tests/ats408-approval-it.test.mjs; tests/ats408-mutation.test.mjs
