# Test Design: `apps/studio/app/components/approval/ApprovalPanel.tsx`

Source: `apps/studio/app/components/approval/ApprovalPanel.tsx`
Source-SHA256: `db8c8dd7f43d441b3e6b71bf257c3d06561deb6a31196fa73087e62c0908a639`
Design authority: `apps/studio/app/components/approval/README.md` §4

## Test Strategy

Source static assertions for model import, ARIA/form bindings, no main-branch landing controls or
callbacks, and no I/O; injected button mutation M9 in `os.tmpdir()` scratch copy.

## Verification

tests/ats408-view.test.mjs; tests/ats408-view-mutation.test.mjs
