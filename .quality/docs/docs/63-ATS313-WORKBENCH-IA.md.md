# Technical Design: `docs/63-ATS313-WORKBENCH-IA.md`

Source: `docs/63-ATS313-WORKBENCH-IA.md`

Source-SHA256: `73f452c822f7bf64b718469601390a32659b5d742d911cde0d33efc4f4f1185a`

## Responsibility

ATS-313 的设计先行文档。它把「导航分区可辨识 / 搜索可键盘到达并过滤 /
结果-空态-焦点顺序可区分」收拢为一份模型契约，并明确不得新增与 ATS-111
冲突的状态词。

## Public Contract

- 四态闭合集合保留在 `apps/studio/lib/workbench-state.mjs`；新增的搜索结果
  是正交注解轴，token 为 `search-matches` / `search-no-match`，不占
  `data-state`。
- 新模块落在 `apps/studio/app/components/workbench-ia.mjs`，无 JSX/React
  依赖，供 `node --test` 直接导入。
- 集成者挂载点、DOM 标记与 CSS 类名见该文档 §5。

## Change Notes

首次登记（design-first commit）。实测数字与证据在后续 `feat(ATS-313)` 提交
中补齐；本文件不宣称任何测试已通过。
