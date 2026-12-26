# Technical Design: `apps/studio/app/components/diff-review/DiffReviewPanel.tsx`

Source: `apps/studio/app/components/diff-review/DiffReviewPanel.tsx`
Source-SHA256: `e2059e714fc9b304c17246e7aec6e440fc0a8947f988b57bd72c17846e51b465`
Design authority: `apps/studio/app/components/diff-review/README.md`

## Responsibility

ATS-407 React 雙欄審查面板：只渲染注入的 review，不發請求、不寫文件、無採納控件。

## Verification

tests/ats407-view.test.mjs; tests/ats407-view-mutation.test.mjs
