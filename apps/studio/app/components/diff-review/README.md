# ATS-407 泳道 B：AI 生成 Diff 双栏审查视图设计（`ai-diff-review-view/v1`）

- 泳道：B（W5 波次1），分支 `agent/w5/diff-review-ui`，worktree `F:/ICHOR-wt/w5-diff-review-ui`
- 基线：`b1a290e`（`docs/67-DEV-WBS-2026-12-W5.md` §2/§3 锁定契约）
- 权威契约：`docs/67-DEV-WBS-2026-12-W5.md` §2（`ai-diff-review/v1` 与 `ai-diff-review-view/v1`）
- 独占文件面：`apps/studio/app/components/diff-review/**`、`tests/ats407-view*.test.mjs`、
  `docs/evidence/ATS-407/06-view-ut.log`、`07-view-mutation.log`、`README-view.md`、
  `.quality/docs/apps/studio/app/components/diff-review.md`、
  `.quality/test-design/apps/studio/app/components/diff-review.test.md`

## 1. 目标与硬边界

把泳道 A 产出的 `ai-diff-review/v1` `review` 对象投影为**逐行对齐的双栏审查视图**，
使验收标准「可查看逐文件差异、引用和影响测试；默认不采纳」在无浏览器环境下也可由
纯 JS 模型与源码断言验证。

硬边界：

- 视图层只读：不创建 worktree、不重跑 generator、不解析/拼接文件系统路径、不写文件、
  不发送 HTTP 请求、不调用 git；`review` 由集成者从 `/api/diff-review/review` 获取后注入。
- **默认不采纳**：`banner = {kind:'not-adopted', label:'默认不采纳：请人工逐文件审查', adoptionControls:false}`；
  组件内不存在任何采纳/应用/合并/提交按钮或回调（ATS-408 才负责审批状态机与落地）。
- 不覆盖 ATS-111 四态词表（「暂无内容 / 加载失败 / 已取消 / 加载中」）；本面板使用
  `data-diff-review-*` 与 `data-default-disposition="not-adopted"` 标记，不写 `data-state`。
- `columns.mjs` 是纯 ES module：无 React、无 `node:fs`、无网络、无 DOM 依赖，可被
  Node 直接 `import`；digest 用内置纯 JS SHA-256 实现，避免客户端打包引入 Node 内建模块。
- 不新增 NAV_TABS，不修改 `page.tsx` / `globals.css` / `workbench-ia.mjs` / `server/**`。

## 2. 纯视图模型 `columns.mjs`

导出：

- `DIFF_REVIEW_VIEW_CONTRACT_VERSION = 'ai-diff-review-view/v1'`
- `NO_IMPACTED_TESTS_LABEL = '无自动识别的影响测试'`
- `buildColumns(review, selectedPath?)`
- `selectFile(review, path)`
- `displayRefValue(value)`（UI 显示用：命中本机绝对路径特征时返回 `'[已隐藏本机路径]'`）

### 2.1 `files` 只读投影

`files` 是 `review.files` 的冻结投影数组，逐项仅含
`{path, status, hunks, added, deleted, context, changed}`：

- `hunks` 为该文件的 hunk 数；`added` / `deleted` / `context` 为对应 `rows[].kind` 行数；
  `changed = added + deleted`（逐文件差异行数统计）。
- 不修改 `review.files` 中的任何对象；投影与返回视图均为冻结对象。

### 2.2 `selectedPath` 与 `selectFile(review, path)`

- `selectedPath` 缺省取 `review.files[0].path`；无文件时为 `null`。
- `selectFile(review, path)` 只接受 `review.files[].path` 的**精确字符串相等**，且先通过
  `isSafeSelectionPath`（非空、不含 `..`、不以 `/` 开头、不含 `\` 与控制字符）；
  命中时返回该原始 file 对象引用，绝不解析或拼接文件系统路径。
- 其他路径（含 `..`、绝对路径、反斜杠、未列出路径、非字符串）抛
  `Error`，带 `code: 'DIFF_REVIEW_VIEW_PATH_INVALID'`；`buildColumns(review, badPath)` 同样拒绝。

### 2.3 双栏对齐 `columns: {left, right}`

单元格形状：`{kind, oldLine, newLine, text, path, hunk, row}`，其中 `path` 为选中文件路径，
`hunk` 为该文件 `hunks` 数组下标，`row` 为该 hunk 内 `rows` 下标。

| 源行 kind | left 单元格 | right 单元格 |
|---|---|---|
| `context` | `{kind:'context', oldLine, newLine, text}` | 同文本、同 `oldLine/newLine` |
| `del` | `{kind:'del', oldLine, newLine:null, text}` | `{kind:'empty', oldLine:null, newLine:null, text:''}` |
| `add` | `{kind:'empty', oldLine:null, newLine:null, text:''}` | `{kind:'add', oldLine:null, newLine, text}` |

跨 hunk 之间在左右两栏同时插入一行
`{kind:'empty', oldLine:null, newLine:null, text:'', path, hunk: 下一个 hunk 下标, row: null, separator: true}`，
保证 `left.length === right.length` 恒真，且视觉上区分 hunk。

### 2.4 `banner`、`summary`、`evidenceRefs`、`impactedTests`

- `banner` 冻结为 `{kind:'not-adopted', label:'默认不采纳：请人工逐文件审查', adoptionControls:false}`，
  视图对象里不存在 `adopt` / `apply` / `merge` / `commit` 回调或开关。
- `summary`：`{contract, defaultDisposition, files, hunks, added, deleted, changed, rows, selectedPath,
  impactedTestsUnknown, noImpactedTestsLabel}`，数值全部来自投影逐条计数。
- `evidenceRefs`：按「review 级 → 选中文件级 → 该文件的 hunk 级」顺序收集
  `{kind, label, value, source, origin}`，以 `[kind,label,value,source]` 去重并保留首次来源，
  不混入未选中文件的引用；`displayRefValue` 仅在 UI 渲染时做绝对路径脱敏，模型值保持可复算。
- `impactedTests`：同顺序收集 `{uid, title, reason, matchedIn, line?, origin}`，按 `uid` 去重；
  为空时返回空数组，UI 诚实显示 `NO_IMPACTED_TESTS_LABEL`（「无自动识别的影响测试」），不编造。

### 2.5 `digest`

`digest = sha256(canonicalJson(viewWithoutDigest))`：键字典序排序、剔除 `undefined`、
数组保持原序、UTF-8 编码后以纯 JS SHA-256 计算十六进制摘要。摄入任何内容（列、引用、
影响测试、banner、summary）都会改变 digest；测试用独立的 `node:crypto` 实现复算比对。

## 3. React 组件 `DiffReviewPanel.tsx`

- `'use client'`；仅相对 import `./columns.mjs` 与 `react` / `lucide-react`（`apps/studio/package.json`
  已声明 `lucide-react ^0.468.0`）。
- Props：`{ review, onClose? }`。`review` 由集成者从 `/api/diff-review/review` 获取后注入；
  `onClose` 仅用于关闭面板，不是采纳动作。
- 内部：`useState` 保存 `selectedPath`，`useMemo` 调用 `buildColumns(review, path)`；
  点击文件先调用 `selectFile(review, path)` 结构化校验，再写入 state。
- 渲染：默认不采纳横幅（`role="status"`、`data-adoption-controls="false"`、文案取 `view.banner.label`）、
  文件选择列表（逐文件 `+added -deleted`）、语义 `<table>` 双栏（行号 + `+/-` 标记 + 等宽字体）、
  证据引用清单（`kind/label/displayRefValue(value)`，不显示绝对路径）、影响测试清单
  （空时显示「无自动识别的影响测试」）。
- 可访问性：外层 `role="region" aria-label="AI 生成 Diff 双栏审查"`；
  文件列表 `aria-current`；不改 ATS-111 四态词表与 `data-state` 语义。
- 组件绝不出现采纳/应用/合并/提交控件，不调用 `fetch`、不写文件、不调用 git。

### 3.1 集成者挂载点（不在本泳道文件面）

集成者在 `apps/studio/app/page.tsx` 现有页签（如 `evidence` 或 `catalog` 内的详情区）中：
1. 从 `/api/diff-review/review` 获取 `review` 并以 state 持有；
2. 渲染 `<DiffReviewPanel review={review} onClose={() => setReview(null)} />`；
3. **不新增 NAV_TABS**，保持 ATS-313 七目的地契约；样式类统一前缀 `.diff-review-*`。

## 4. 测试与负控矩阵

| 编号 | 断言 | 文件 |
|---|---|---|
| UT-407-V01 | 契约版本、纯模块无 React/fs/网络/DOM 依赖 | `tests/ats407-view.test.mjs` |
| UT-407-V02 | 双栏逐行对齐：左右等长、context/del/add 语义与行号、单元格定位字段、原对象不变 | 同上 |
| UT-407-V03 | 跨 hunk 分隔行左右对齐 | 同上 |
| UT-407-V04 | 默认选中首文件、`selectFile` 精确匹配与切换 | 同上 |
| UT-407-V05 | 越界/未列出/非字符串路径结构化拒绝，含 `buildColumns` 同口径 | 同上 |
| UT-407-V06 | 证据引用与影响测试汇总去重、来源保留、空影响测试诚实文案、绝对路径脱敏 | 同上 |
| UT-407-V07 | banner 默认不采纳、无采纳开关 | 同上 |
| UT-407-V08 | digest 独立复算、键序无关、内容变更敏感 | 同上 |
| UT-407-V09 | 组件源码静态断言：无采纳控件、无请求/写文件、ARIA 与模型导入 | 同上 |
| UT-407-V10 | 只读投影冻结 | 同上 |

负控 `tests/ats407-view-mutation.test.mjs` 在 `os.tmpdir()` 临时副本注入缺陷，
每项要求**指定编号**断言变红，未变异树全绿：

| id | 注入缺陷 | 期望变红 |
|---|---|---|
| M1 | `add` 行删去左栏补空 | UT-407-V02 |
| M2 | `del` 行删去右栏补空 | UT-407-V02 |
| M3 | 左右栏插入额外行导致不等长 | UT-407-V02 |
| M4 | `context` 右栏行号漂移 | UT-407-V02 |
| M5 | 越界路径被接受（校验闸失效） | UT-407-V05 |
| M6 | banner 改为可采纳（`adoptionControls:true`） | UT-407-V07 |
| M7 | digest 不覆盖内容（只摘要 banner） | UT-407-V08 |
| M8 | 证据引用被丢弃 | UT-407-V06 |
| M9 | 影响测试被丢弃 | UT-407-V06 |
| M10 | 组件新增采纳按钮 | UT-407-V09 |

证据日志：`docs/evidence/ATS-407/06-view-ut.log`、`07-view-mutation.log`，头部写 commit 锚点、
`node --version`、`process.platform`，内容为真实 `node --test` 输出。

## 5. 诚实边界

- 本泳道无 `node_modules` / `.next`，不执行 Next 构建与真实浏览器 ST；组件与 React 19 / Next 16
  的风格兼容性仅做源码静态断言与模型 UT，**真浏览器 ST、屏幕阅读器实测由集成者负责**。
- 静态源码扫描不能替代运行时 DOM 渲染；`columns.mjs` 的模型语义已由 UT 与负控覆盖。
