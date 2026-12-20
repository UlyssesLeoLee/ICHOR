# ATS-313 统一工作台信息架构、搜索与键盘操作（设计 / 契约 / 验收）

- 泳道：A（W4 波次1），分支 `agent/w4/workbench-ia`，worktree `F:/ICHOR-wt/w4-workbench-ia`
- 基线：`11d6229`（W4 计划 tip）
- 日期：2026-12-19（UTC-8）
- 评审修订（2026-12-20，PST）：分支 `agent/w4fix/ia`，worktree `F:/ICHOR-wt/w4fix-ia`，基线 `0a8e7a6`。按 code review 修订两处：① 列表过滤改为一次性构造带真实 key 与原始记录引用的工作台条目、过滤后直接使用返回条目（移除 `'f'+i` 合成 key 与反解）；② `contextSnapshot` / `switchTabContext` 定位为模型级契约辅助（方案 A）：`page.tsx` 以顶层 state 持有上下文键、不要求 import，UT/VT 把「切 tab 保留哪些键」钉在真实源码上。
- 权威 WBS：`docs/WBS.xlsx`（本泳道**不写真实工作簿**，只交付 `tools/update_wbs_ats313.py` 与副本自验）
- 关联：ATS-111 四态与键盘模型（`docs/05-UI-UX.md` §2 / §4.1、`apps/studio/lib/workbench-state.mjs`）、ATS-214 用例搜索与筛选、ATS-215 证据工作台、ATS-216 质量概览

## 1. 目标与硬边界

ATS-313 把「导航分区、搜索、结果/空态、焦点顺序」从彼此独立的界面约定收拢成**一份可测的模型 + 一处挂载**：

1. 导航分区可辨识：三个分区有可见文字标题、稳定的 `data-nav-section`、唯一的当前项标记；分区不是靠颜色区分。
2. 搜索可键盘到达并过滤工作台条目：`Ctrl+P`（及 Tab）落到同一个搜索框；一个查询同时作用于导航条目、当前侧栏列表与目录用例，**不产生第二份查询状态**。
3. 结果/空态/焦点顺序可区分且与可见状态一致：搜索结果有独立词表；它绝不冒充 ATS-111 的四态，也绝不覆盖加载中/失败/已取消/无项目态。

**硬边界**：

- ATS-111 的四态是**闭合集合**（`empty / error / cancelled / loading`），其标签「暂无内容 / 加载失败 / 已取消 / 加载中」逐字保留。ATS-313 **不新增状态词、不新增第五态、不修改 `apps/studio/lib/workbench-state.mjs`**。搜索结果是与「请求结果」正交的**注解轴**，词表见 §3。
- 不修改 `server/index.mjs`、`server/core.mjs`、`docs/WBS.xlsx`、`CHECKSUMS.sha256`、`docs/00-INDEX.md`、`docs/16-BASELINE-ADR.md`、`docs/62-DEV-WBS-2026-12-W4.md` 及其它 ATS 证据目录。
- 不引入端口字面量；文档一律写「默认端口（ATS_PORT）」。
- 便携 UI（`apps/studio/public/fallback.html`）不在本泳道文件面，未同步（诚实边界，见 §8）。

## 2. 信息架构（模型）

新增纯 JS 模块 `apps/studio/app/components/workbench-ia.mjs`（无 JSX、无 React 依赖，可被 `node --test` 直接导入）。

| 分区 id | 可见标题 | 条目（tab / 名称） | 目的地与「无死路」兜底 |
|---|---|---|---|
| `execute` | 测试与执行 | `catalog` 测试目录、`runs` 执行中心 | 目录→侧栏用例列表；运行→运行记录；无项目/无记录时显示 ATS-111 对应面板并给出「添加项目 / 运行一次」下一步 |
| `assess` | 质量与证据 | `quality` 质量概览、`evidence` 证据工作台、`trace` 需求追踪 | 各自有指标卡/失败列表/需求列表；无数据时显示明确空态与来源说明（`.aitest/*.json`、运行记录） |
| `govern` | 边界与配置 | `security` AI 数据安全、`architecture` 架构和限制 | 凭据引用/授权表、架构边界说明；无引用时显示「尚无引用」而非「加载失败」 |

模型导出：

- `NAV_SECTIONS`：冻结的三分区表，每项 `{id,label,entries:[{tab,label,keywords}]}`；七个 tab 恰好出现一次。
- `navSectionOf(tab)` / `navEntryOf(tab)`：当前 tab 的分区与条目；未登记 tab 返回 `null`（不猜测）。
- `filterNavEntries(query)`：`{query, total, matched, sections}`，查询按大小写不敏感的子串匹配 `label / id / keywords`；空查询返回全部分区；无命中分区的条目被过滤但**分区标题仍在模型中可枚举**，界面显示一行「导航中没有匹配的分区」提示，不把导航做成空页面。
- `filterWorkbenchEntries(query, entries)`：`{query, total, matched, items}`，`entries` 为 `{key,title,detail?,keywords?}`；用于运行记录、失败用例、需求列表的同一套匹配口径。`entries` 允许携带渲染所需的额外字段（例如原始记录引用）；过滤按 `title / detail / key / keywords` 匹配，`items` 是**原条目对象的子集**（不重包装、不重编码 key）。视图必须一次性构造带真实 key 的条目，过滤后直接渲染 `items`，不得合成 `'f'+i` 之类的位置 key 再反解。
- `navDestinationFor(tab)`：`{region,emptyHint}`；七项都有落点与兜底，`null` 表示死路，测试禁止出现。
- `contextSnapshot(view)`：从视图状态中挑出跨 tab 必须保留的键（`caseFilter / selected / source / draft / runDetail / evidenceRunId / view`；唯一的文本查询是 `caseFilter.query`，见 §3），`switchTabContext(snapshot, nextTab)` 只改 `tab`，不重置这些键。**定位（方案 A）**：这两个函数是模型级契约辅助，用于把「切 tab 保留上下文」变成可测断言；`page.tsx` 以顶层 `useState` 直接持有同名键（`caseFilter / selected / source / draft / runDetail / evidenceRunId / view` 与 `tab`），**不要求 import 或调用**它们。UT-313-07 断言切换后全部键保留，VT-313-01g 断言这些键确实是 `page.tsx` 的顶层 state——文档不要求代码不做的接线，也不留导出却无人按契约说明的悬空。

## 3. 搜索与结果词表

**一个查询**：仍然只有 `caseFilter.query`（ATS-214 的共享筛选条件）作为文本查询源。目录用例继续走 `filterCases` 的交集语义；导航、运行、失败用例、需求列表走 `filterWorkbenchEntries`。不做第二份 `searchQuery` state，避免两框漂移。

`searchResultState({query,total,matched,panelKind})`：

| 条件 | 返回 | 界面文案（token） | 语义 |
|---|---|---|---|
| `query` 为空 | `null` | — | 没有搜索结果可报 |
| `panelKind` 为 `loading/error/cancelled/no-project` | `null` | — | ATS-111 面板优先；搜索注解不得覆盖请求状态 |
| 有查询且 `matched>0` | `{kind:'matches',label:'找到 N 条',...}` | `search-matches` | 结果数，随查询重算 |
| 有查询、`total>0` 且 `matched=0` | `{kind:'no-match',label:'没有匹配的条目',...}` | `search-no-match` | **不是**「暂无内容」；附「清空搜索可恢复全部条目」 |
| 有查询、`total=0` | `null` | — | 由 ATS-111 `empty`（或运行列表空态）说话 |

`SEARCH_RESULT_LABELS` 与 `WORKBENCH_STATES[*].label` 逐字不相等，测试断言此不相交性；`search-no-match` 只是 `data-search-state` 的取值，**不是** `data-state`（ATS-111 四态的机器 token 保持独占）。

## 4. 键盘与焦点一致性

- `FOCUS_ORDER` 不变：`rail → refresh → project-select → add-project → search → sidebar → select-bar → panel → content`。
- 新增的分区标题是 `<div>`/`<h3>`，**不可聚焦**；搜索框仍是唯一 `[data-region="search"] input`，位于 `add-project` 之后、`sidebar` 列表之前，因此 DOM 顺序与 ATS-111 顺序一致。
- `Ctrl+P` 沿用 `keyCommandFor` 与 document 级监听，在任意 tab 都能把焦点移到该搜索框；弹窗/信任/冲突态仍消费按键（`preventDefault`），焦点不外泄。
- `iaFocusStops(visible)` 返回可见状态下的焦点区序列；规则：隐藏的区不产生焦点停止点，且序列必须满足 ATS-111 的 `observedFocusOrderIsConsistent`。测试用「打乱顺序」与「报告隐藏区」两条注入缺陷证明该比对会失败。
- 结果摘要用 `role="status" aria-live="polite"`，只播报搜索注解；ATS-111 加载失败的 `role="alert" aria-live="assertive"` 不被改写。

## 5. 集成者挂载契约（若 rebase 冲突需手工接线）

新模块：`apps/studio/app/components/workbench-ia.mjs`。`page.tsx` 需要：

1. `import {NAV_SECTIONS,filterNavEntries,filterWorkbenchEntries,searchResultState,navDestinationFor} from './components/workbench-ia.mjs';`（`contextSnapshot` / `switchTabContext` 是 §2 的模型级契约辅助，`page.tsx` 不 import。）
2. 导航：在 `[data-region="rail"]` 内按 `NAV_SECTIONS` 顺序渲染分组；每组 `<div className="rail-section" data-nav-section={id} role="group" aria-label={label}>` 内含可见 `<span className="rail-section-label">{label}</span>`；条目保留原 `.rail-btn`、`aria-label`、`aria-current`（仅当前 tab 且该条目未被搜索过滤时设置）。
3. 搜索：把 `[data-region="search"]` 的 `<input>` 移出 `tab==='catalog'` 条件，放到侧栏顶部；保留 `aria-label="查找用例名、文件或标签"`（ATS-214 探针按此定位）与 `searchRef`（ATS-111 `Ctrl+P` 目标）；容器加 `data-search-state={query? 'active':'idle'}`。
4. 结果摘要：`[data-region="search-result"]` 只在 `searchResultState(...)` 非 `null` 时渲染，带 `data-search-state`、`role="status" aria-live="polite"`，文案取模型 label。
5. 列表过滤：目录用既有 `filterCases`；运行/失败/需求列表先把每条记录**一次性**映射成工作台条目 `{key,title,detail,keywords,<原始记录引用>}`（key 用真实标识：运行用 `r.id`、需求用 `r.uid`、失败用例用 `file:line:title#运行内下标` 复合键以保证同一运行内唯一），再用 `filterWorkbenchEntries(caseFilter.query, entries)` 过滤，直接渲染返回的 `items`（每项携带原始记录引用，点击/选中仍用真实记录与真实下标）；不得合成 `'f'+i` 之类的位置 key 再反解。
6. 样式：`apps/studio/app/globals.css` 增加 `.rail-section / .rail-section-label / .search-result / .nav-filter-note`，焦点环沿用 ATS-111 的 `:focus-visible` 规则，不写 `outline:none`。
7. 不需要任何 HTTP 路由、服务端改动或端口配置；集成者无需新增环境变量。
8. 上下文：`page.tsx` 以顶层 state 持有 `caseFilter / selected / source / draft / runDetail / evidenceRunId / view` 与 `tab`；不 import `contextSnapshot` / `switchTabContext`（它们是 §2 的模型级契约辅助，由 UT-313-07 与 VT-313-01g 钉住与真实源码一致）。

## 6. 验收与测试映射

| 编号 | 验收断言 | 测试位置 |
|---|---|---|
| UT-313-01 | 三分区、七条目、无重复 tab、标签互不相同 | `tests/ats313-ia.test.mjs` |
| UT-313-02 | 导航过滤：空查询全量、大小写不敏感、命中数正确、无命中时提示 | 同上 |
| UT-313-03 | 工作台条目过滤：标题/文件/关键词命中，`total/matched` 对账 | 同上 |
| UT-313-04 | 搜索结果词表与 ATS-111 四态标签不相交；`no-match` 不是「暂无内容」 | 同上 |
| UT-313-05 | 加载/失败/取消/无项目态下搜索注解为 `null`，不覆盖四态 | 同上 |
| UT-313-06 | 焦点顺序：不可聚焦分区标题不占停止点；隐藏区不产生停止点；打乱顺序被拒 | 同上 |
| UT-313-07 | 七条目均有目的地与兜底提示；切 tab 保留全部上下文键（键集与 `page.tsx` 顶层 state 一致） | 同上 |
| VT-313-01 | 视图接线：分组容器、搜索常驻、结果摘要绑定模型、`aria-current` 条件、四态面板仍在；列表条目一次性构造（真实 key + 原始记录引用）并直接渲染返回 `items`，无合成 key 反解 | `tests/ats313-view.test.mjs`（源码扫描） |
| VT-313-01g | 上下文键均为 `page.tsx` 真实顶层 state；唯一查询在 `caseFilter.query`；`tab` 是切换时唯一改变的键 | `tests/ats313-view.test.mjs`（源码扫描） |
| VT-313-02 | 与 ATS-111 既有模型测试共存：`node --test tests/workbench-state.test.mjs` 全绿 | 定向命令 |
| NC-313 | 每项核心断言至少一条注入缺陷负控，绿/红成对 | `tests/ats313-mutation.mjs` |

定向命令（不跑全量 `npm test`）：

```bash
node --test tests/ats313-ia.test.mjs tests/ats313-view.test.mjs tests/workbench-state.test.mjs
node tests/ats313-mutation.mjs
```

## 7. 负控矩阵（注入缺陷 → 期望变红）

| id | 注入缺陷 | 应被哪条断言抓住 |
|---|---|---|
| M1 | 两个分区共用可见标题 | UT-313-01 |
| M2 | 导航过滤对查询视而不见（恒返回全量） | UT-313-02 |
| M3 | 工作台条目过滤把 `matched` 写成 `total` | UT-313-03 |
| M4 | `no-match` 文案改成 ATS-111 的「暂无内容」 | UT-313-04 |
| M5 | 加载中仍返回 `no-match` 注解 | UT-313-05 |
| M6 | 隐藏区仍进入焦点序列 | UT-313-06 |
| M7 | 某条目失去兜底提示（死路） | UT-313-07 |
| M8 | `switchTabContext` 丢失上下文键（只返回 `tab`） | UT-313-07 |
| V1 | 视图里搜索框重新缩进 `tab==='catalog'` 条件 | VT-313-01 |
| V2 | 结果摘要改用 `data-state` 冒充 ATS-111 四态 | VT-313-01 |
| V3 | 上下文键不再是 `page.tsx` 的顶层 state | VT-313-01g |
| V4 | 失败用例过滤退回 `'f'+i` 合成 key | VT-313-01f |

负控脚本在临时目录复制模块/视图与测试，只改副本；未变异树必须全绿，每个变异树必须至少一条指定测试变红，日志写 `docs/evidence/ATS-313/04-mutation.log`。

## 8. 证据与诚实边界

- 证据目录 `docs/evidence/ATS-313/`，日志头写 commit 锚点、时间戳、node、platform、命令；`00-` 前缀留给集成者校验和与日志。README 记录实测数字与未验证项；评审修订后的日志锚点为修订提交，计数以日志为准（WBS 更新器从日志读取，不手抄）。
- 真实浏览器静态导出 + 真实 Bridge 的 ST **未验证**：本 worktree 无 `node_modules`/`.next`，且 W4 纪律禁止跑全量构建；本泳道只交付纯模型 UT、源码接线检查与负控。集成者需要在收口阶段按 ATS-111 ST 的方式补跑一次真实浏览器确认。
- 屏幕阅读器（NVDA/JAWS/VoiceOver）、对比度实测、窄屏手测未做；断言的是 ARIA 语义与 DOM 标记，不等于实机播报。
- 便携 UI 未同步；运行列表轮询失败的「已过期」标注等 ATS-111 后续能力保持原样。
- 因上述 ST 未验证，WBS 更新器默认写 `待审核` + 完成率 `1`（100%），T 列写明未验证项与复现步骤；不写「已完成」。

## 9. WBS 更新器契约

`tools/update_wbs_ats313.py`（仿 `tools/update_wbs_ats218.py`）：surgical XML patch + 内联字符串，不调用 openpyxl 重存；数字只从**已提交证据日志**读取；`--xlsx` 副本模式；重复运行幂等；与 `tools/wbs_common.py` 的 `MARKERS` 追加 `【ATS-313】` 同 commit。副本自验用 stdlib `zipfile` 读回，不依赖 openpyxl。泳道绝不写真实 `docs/WBS.xlsx`。
