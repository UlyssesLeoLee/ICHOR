# ATS-DD-058 React Flow 血缘图、筛选与节点联动（ATS-310｜S3 / v0.3.0｜前端）

- 文書 ID: ATS-DD-058
- 対応 WBS: ATS-310（S3 / v0.3.0 / 前端 / FE，P1，7 人日）
- 対応 WBS 验收原文: 「图谱视图；点击 Requirement 显示关联用例与 Evidence；
  支持孤立节点提示」
- 前置: ATS-307（追踪图 model/builder/query，待审核 100%）
- 状態区分の凡例: `IMPLEMENTED` = 代码已实现且有实测证据 / `DESIGNED` = 仅设计未实现
- 本书的中心命题: **图是数据的投影，不是数据的第二份拷贝。** 客户端只做
  纯变换（trace → 节点/边），变换是零依赖纯函数、可被 node --test 直接
  实测；React Flow 只是渲染器。孤立节点是图的事实，必须显式说出来，
  不许被布局或筛选藏起来。

---

## 1. 目的与完成定义

| # | 完成定义 | 本书該当箇所 | 状態 |
|---|---|---|---|
| AC-1 | 图谱视图：Requirement→TestCase→Evidence 血缘图（@xyflow/react v12） | §3/§4 / `GraphView.tsx` | IMPLEMENTED（静态断言；浏览器渲染 ST 未验证，见 §7） |
| AC-2 | 点击 Requirement 联动显示关联用例与 Evidence | §4.3 / `selectionDetail()` + 侧栏 | IMPLEMENTED（变换层 UT+真实 Bridge IT；点击交互的浏览器实测未验证） |
| AC-3 | 孤立节点（无边）显式提示 | §3.3 / `isolatedNodes()` + 横幅/徽标 | IMPLEMENTED（UT+IT；变异负控有判别力） |
| AC-4 | 筛选（按类型/状态） | §3.4 / `applyFilters()` | IMPLEMENTED（UT+IT） |
| AC-5 | 数据来自 `/api/traceability` 既有端点（只读） | §2 | IMPLEMENTED（真实 Bridge IT 全链） |
| AC-6 | 组件以导出交付，不改 page.tsx/globals.css；变异负控入证据 | §4/§6 | IMPLEMENTED |

## 2. 数据源：既有端点 + 一处**加法**扩展

`/api/traceability`（ATS-307）已有两种回答：

* 无参数 → 摘要（`coverageReport()` 的计数与缺口）；
* `?requirement=KEY` → 一条链的完整下钻（`traceRequirement()`：六个 hop
  的节点 + 逐用例的 scripts/runs/evidence 明细）。

下钻回答已经携带本图所需的全部节点与关联（evidence 经 run  joining 到
用例，是服务端算好的事实）。缺的只有一样：**需求键的枚举**——摘要只有
计数，没有键列表，客户端无法知道该下钻谁。

因此本任务在 `server/traceability/builder.mjs`（本泳道独占目录）的
`checks` 对象里**追加**一个字段（摘要路由把 `graph.checks` **原样**转发
为响应的 `checks` 字段，这是不动 `server/index.mjs` 就能把枚举送达客户端
的唯一既有通道）：

```js
requirementIndex: chains.map((c) => ({
  key: c.requirementKey, uid: c.requirement,
  coverage: c.coverage, complete: c.complete, gaps: c.gaps.length,
}))
```

这是纯加法：既有字段一个不动，`server/index.mjs` 一行不改（它已经原样
转发 `checks`），307 的 UT/IT 回归保持绿（其对 checks 的断言逐字段，
不 deepEqual 整个对象）。客户端流程：

1. `GET /api/traceability` → `checks.requirementIndex[]`（缺该字段时
   显式报错「Bridge 摘要缺少 requirementIndex 列表」——不猜、不轮询
   FR-001..N）；
2. 对每个 key `GET /api/traceability?requirement=KEY`（只读）；
3. 纯变换 `buildLineage(traces)` 投影成图。

## 3. 纯变换层（lineage-graph.mjs，零依赖）

新文件 `apps/studio/app/components/lineage-graph.mjs`（与组件同目录、
ATS-310 专属命名，泳道独占新文件）。**不 import React / @xyflow**，
node --test 可直接加载实测——这是「组件只能静态断言」环境下把可测逻辑
从 TSX 里剥出来的唯一诚实办法。

### 3.1 buildLineage(traces)

三类节点（验收的三段血缘）：

| kind | id | status | 来源 |
|---|---|---|---|
| `requirement` | requirementUid | coverage（verified/failed/…） | trace 顶层 |
| `testcase` | 用例节点 uid（chain 的 testcase hop） | declaredStatus（PASS/PENDING/…，缺省 UNKNOWN） | trace.cases + chain |
| `evidence` | 证据节点 uid | `archived` | trace.cases[].evidence |

两类边：`requirement -covers-> testcase`（每条链的用例列表）、
`testcase -verified-by-> evidence`（用例明细里的证据，服务端已经过 run
join）。节点/边按 uid **去重**：共享用例（两条需求列同一用例）与共享
证据（一份 transcript 验多条用例）只产生一个节点，边各归各的链。
`found:false` 的 trace 显式跳过（不发明节点）。

### 3.2 确定性布局

`toFlowElements()` 按 kind 分列（requirement x=0 / testcase x=360 /
evidence x=720），列内按 key 排序、y=序号×80。同一份数据两次变换
deepEqual 一致——没有随机布局，图可以跨次对照。

### 3.3 孤立节点

`isolatedNodes(lineage)`：在**完整图**（筛选前）上度数为 0 的节点。
典型事实：没有任何用例的需求（RTM 的 TBD 行）。UI 两处显式提示：
顶部横幅「孤立节点（无边）：N 个——键列表」+ 节点标签前缀「⚠ 孤立」。
筛选不会把孤立节点「洗掉」：孤立判定先于筛选，被筛掉的孤立节点仍在
横幅计数里（横幅数的是完整图）。

### 3.4 筛选

`applyFilters(lineage, {kinds, status})`：kinds 是保留的节点类型集合；
status 为 `'all'` 或某一状态词（requirement 的 coverage / testcase 的
declaredStatus / evidence 的 archived，取并集供下拉）。节点须同时满足
类型与状态；**边只在两端都保留时保留**（不出现悬空边）。

### 3.5 节点联动

`selectionDetail(lineage, requirementKey)`：从留存的 trace 返回
`{found, requirement, coverage, cases:[{testcase, level, declaredStatus,
present, evidence:[{file, sha256, subKind}]}], evidenceCount, isolated}`。
点击 Requirement 节点 → 侧栏渲染该需求的用例与 Evidence 列表；同时经
可选 prop `onRequirementSelect(key)` 通知集成者（与页面其它面板联动）。

## 4. 组件（GraphView.tsx，导出交付）

`apps/studio/app/components/GraphView.tsx`，`'use client'`：

* `import { ReactFlow, Background, Controls } from '@xyflow/react'`
  （v12，package.json 已含 ^12.9.0）+ `import '@xyflow/react/dist/style.css'`
  （库自带样式，**不是** globals.css）；其余样式全部内联。
* 数据经 `lib/api.ts` 的 `api()`（Bridge 默认端口 ATS_PORT，组件内不出现
  端口字面量）；全部请求 GET，只读。
* 状态：lineage / kinds 复选（需求/用例/证据）/ status 下拉 / selected。
  `useMemo(toFlowElements)` 派生渲染数据；`onNodeClick` 仅对
  requirement 节点置 selected 并回调 `onRequirementSelect`。
* 摘要缺 `checks.requirementIndex` 字段 → 显式错误文案（旧 Bridge 不假装能画）。
* 集成者挂 `<GraphView onRequirementSelect={...} />` 即可；本任务不改
  page.tsx / globals.css。

## 5. 测试与负控落点

* `tests/ats310-lineage.test.mjs`（UT）：合成 trace——共享用例/证据去重、
  孤立判定、类型/状态筛选（边不悬空）、selectionDetail、布局确定性、
  found:false 跳过。
* `tests/ats310-lineage-it.test.mjs`（IT）：**真实 Bridge 进程**
  （spawn `server/index.mjs`，`ATS_DATA_DIR` 隔离 + `freePort()` 取
  `ATS_PORT`，仿 ats307 IT）：摘要 requirementIndex 列表与 chains 数一致 →
  逐需求下钻 → buildLineage → 孤立需求集合与「链无用例」的需求集合
  一致 → 有证据需求的 selectionDetail 非空 → 筛选后无悬空边。
* `tests/ats310-graphview.test.mjs`：组件静态断言（仿 ATS-211/411 风格：
  React Flow 接线、点击联动、孤立横幅、筛选控件、只读与端口纪律）。
* `tests/ats310-mutation.test.mjs`（负控，锚点替换前 CRLF→LF 归一化）：
  * M1 孤立判定被致盲（恒返回空）→ 孤立需求不被报告，守卫红；
  * M2 状态筛选被短路 → 非目标状态泄漏，守卫红；
  * M3 联动明细丢证据 → 侧栏数据无 Evidence，守卫红；
  * M4 需求→用例边被断掉 → 血缘断链、用例成孤立，守卫红。
  每个变异双向断言：变异体失去性质、真实模块保持性质。

## 6. 边界（不改的东西）

`server/index.mjs`、`page.tsx`、`globals.css` 一行不改；builder.mjs 只做
§2 的加法扩展（307 回归实测保持绿）；不新增任何写路径。

## 7. 未验证项（如实）

* **浏览器渲染 ST：未验证。** 本机无 node_modules（@xyflow/react 未安装、
  TSX 未经编译/类型检查），React Flow 的实际渲染、点击交互、筛选控件
  的可用性只有静态断言与变换层实测。复现步骤：集成者 `npm install` 后
  按 §4 挂 `<GraphView />`，`npm start`（默认端口 ATS_PORT），打开图谱
  视图：核对三类节点与边、点击 Requirement 看侧栏用例/Evidence、核对
  孤立横幅与筛选。
* 变换层 IT 走的是真实 Bridge 的既有端点（含 §2 扩展），但**页面内**的
  端到端（组件 fetch → 渲染）未实测——组件数据路径只有静态断言。