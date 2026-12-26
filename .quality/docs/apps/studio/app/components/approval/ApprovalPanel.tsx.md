# Technical Design: `apps/studio/app/components/approval/ApprovalPanel.tsx`

Source: `apps/studio/app/components/approval/ApprovalPanel.tsx`
Source-SHA256: `4f151ee143a7d84a7e03fa18b5cc27a2a25fe7fa68bb6c2c2f5df7601401f423`
Design authority: `apps/studio/app/components/approval/README.md`

## Responsibility

ATS-408 React 人工審批閉環面板：只渲染注入的 session，展示時間線/步驟台賬/人工審批表單，
不發請求、不寫文件、無主分支自動落地控件。

## Verification

tests/ats408-view.test.mjs; tests/ats408-view-mutation.test.mjs
