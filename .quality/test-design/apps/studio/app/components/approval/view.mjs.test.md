# Test Design: `apps/studio/app/components/approval/view.mjs`

Source: `apps/studio/app/components/approval/view.mjs`
Source-SHA256: `61399e2b5c7b742d38b73ea3cf5781bd9b9566abdd091bb179365d19bcbe77c0`
Design authority: `apps/studio/app/components/approval/README.md` §4

## Test Strategy

Pure ES module imported directly by `node --test`; independent `node:crypto` recomputation of
digest; injected-defect negative controls M1–M8 in `os.tmpdir()` copies with LF-normalised anchors.

## Verification

tests/ats408-view.test.mjs; tests/ats408-view-mutation.test.mjs
