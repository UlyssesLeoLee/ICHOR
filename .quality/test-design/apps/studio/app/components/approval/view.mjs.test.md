# Test Design: `apps/studio/app/components/approval/view.mjs`

Source: `apps/studio/app/components/approval/view.mjs`
Source-SHA256: `4343914ccaeac87f7c3ac190d461a1b8a57930377925a9bc265448530d9a46af`
Design authority: `apps/studio/app/components/approval/README.md` §4

## Test Strategy

Pure ES module imported directly by `node --test`; independent `node:crypto` recomputation of
digest; injected-defect negative controls M1–M8 in `os.tmpdir()` copies with LF-normalised anchors.

## Verification

tests/ats408-view.test.mjs; tests/ats408-view-mutation.test.mjs
