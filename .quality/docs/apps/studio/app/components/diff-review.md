# Technical Design: `apps/studio/app/components/diff-review`

Source: `apps/studio/app/components/diff-review/columns.mjs`, `apps/studio/app/components/diff-review/DiffReviewPanel.tsx`
Source-SHA256: `columns.mjs` = `1c785b32e4332ea289965d55cbca8c3a033be10ce0d545b85fa30e87685f74bf`; `DiffReviewPanel.tsx` = `e2059e714fc9b304c17246e7aec6e440fc0a8947f988b57bd72c17846e51b465`
Design authority: `apps/studio/app/components/diff-review/README.md`（`docs/67-DEV-WBS-2026-12-W5.md` §2/§3）

## Responsibility

ATS-407 泳道 B 的纯 ES module 视图模型与 React 双栏审查面板：把 `ai-diff-review/v1`
的 `review` 投影为左右对齐的双栏差异、逐文件统计、证据引用与影响测试清单，并强制
`banner = {kind:'not-adopted', label:'默认不采纳：请人工逐文件审查', adoptionControls:false}`。

## Public Contract

- `DIFF_REVIEW_VIEW_CONTRACT_VERSION = 'ai-diff-review-view/v1'`；纯模块无 React/fs/网络/DOM 依赖。
- `buildColumns(review, selectedPath?)` -> `{files, selectedPath, columns:{left,right}, summary,
  banner, evidenceRefs, impactedTests, digest}`；左右栏恒等长，每单元格带 `path` 与 `hunk` 索引。
- `selectFile(review, path)` 只接受 `review.files[].path` 精确匹配，其余以
  `code:'DIFF_REVIEW_VIEW_PATH_INVALID'` 结构化拒绝，不解析或拼接文件系统路径。
- `displayRefValue(value)` 脱敏本机绝对路径；`NO_IMPACTED_TESTS_LABEL = '无自动识别的影响测试'`。
- `digest = sha256(canonicalJson(viewWithoutDigest))`（键排序、无 undefined、数组原序，纯 JS SHA-256）。
- `DiffReviewPanel({review, onClose?})` 只读渲染，不渲染采纳/应用/合并/提交控件，不请求、不写文件。

## Dependencies

- Upstream: `ai-diff-review/v1` `review`（由集成者从 `/api/diff-review/review` 注入）。
- Downstream: `apps/studio/app/page.tsx`（集成者挂载，不新增 NAV_TABS）、
  `tests/ats407-view.test.mjs`、`tests/ats407-view-mutation.test.mjs`。

## Change Notes

设计先行登记（ATS-407 泳道 B）；实现后补齐 `Source-SHA256`。
