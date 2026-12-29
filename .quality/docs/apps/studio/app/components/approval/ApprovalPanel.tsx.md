# Technical Design: `apps/studio/app/components/approval/ApprovalPanel.tsx`

Source: `apps/studio/app/components/approval/ApprovalPanel.tsx`
Source-SHA256: `db8c8dd7f43d441b3e6b71bf257c3d06561deb6a31196fa73087e62c0908a639`
Design authority: `apps/studio/app/components/approval/README.md`

## Responsibility

ATS-408 React 人工審批閉環面板：只渲染注入的 session，展示時間線/步驟台賬/人工審批表單，
不發請求、不寫文件、無主分支自動落地控件。

## Verification

tests/ats408-view.test.mjs; tests/ats408-view-mutation.test.mjs
