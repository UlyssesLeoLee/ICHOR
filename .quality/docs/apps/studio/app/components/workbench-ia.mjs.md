# Technical Design: `apps/studio/app/components/workbench-ia.mjs`

Source: `apps/studio/app/components/workbench-ia.mjs`

Source-SHA256: `7b441e23aa33389011ea8fa2b01e145159878fadde81d26d871aa79f6bc5fed4`

## Responsibility

ATS-313 的纯 JS 模型：三分区导航、单一查询的过滤口径、搜索结果注解词表、
焦点停止点、七入口目的地与切 tab 上下文保留。它导入 ATS-111 的
`FOCUS_ORDER` 与四态标签，而不是复制它们。

## Public Contract

- `NAV_SECTIONS` / `NAV_TABS` / `navSectionOf(tab)` / `navEntryOf(tab)`：
  三分区七入口，tab 唯一。
- `filterNavEntries(query)` / `filterWorkbenchEntries(query, entries)`：
  `total` 是过滤前计数，`matched` 是过滤后计数，二者不得相等地冒充。
- `searchResultState({query,total,matched,panelKind})`：四态或空数据时返回
  `null`；注解 token 为 `search-matches` / `search-no-match`，不占 `data-state`。
- `iaFocusStops(visible)` / `focusOrderIsVisible(observed, visible)`：
  隐藏区不产生 Tab 停止点，顺序按 ATS-111 的 FOCUS_ORDER 前向比较。
- `navDestinationFor(tab)` / `contextSnapshot(view)` / `switchTabContext()`：
  无死路、切 tab 不丢上下文。

## Dependencies

- Upstream: `apps/studio/lib/workbench-state.mjs`（只读导入四态标签与焦点顺序）。
- Downstream: `apps/studio/app/page.tsx`（挂载）、`tests/ats313-ia.test.mjs`、
  `tests/ats313-view.test.mjs`、`tests/ats313-mutation.mjs`。

## Change Notes

首次登记（ATS-313 feat commit）。不修改 ATS-111 模型，不新增第五态。
