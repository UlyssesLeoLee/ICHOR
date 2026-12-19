# ATS-DD-047 增量关系校验与变更影响评估（ATS-309｜S3 / v0.3.0｜图谱）

- 文書 ID: ATS-DD-047
- 対応 WBS: ATS-309（S3 / v0.3.0 / 图谱 / BE，P1，5 人日）
- 対応要件: FR-026（Requirement→Script→Run→Evidence 可查询和影响分析）
- 前置: ATS-307（追踪图 model/builder/query）、ATS-308（设计资料与追踪资产导入，只读）
- 状態区分の凡例: `IMPLEMENTED` = 代码已实现且有实测证据 / `DESIGNED` = 仅设计未实现
- 本书的中心命题: **需求变了，哪些测试必须重审，是图能回答的问题；答案必须
  沿边走出来，而不是猜出来。** 影响集合是遍历的结果，`review-required`
  是状态标记，不是对测试代码的修改。

---

## 1. 目的与完成定义

| # | 完成定义 | 本书該当箇所 | 状態 |
|---|---|---|---|
| AC-1 | 对追踪图增量变更（增/改/删 Requirement/Design/TestCase 链接）做一致性校验：悬空引用、环、重复边、版本失配，返回结构化问题清单 | §4 / `validateIncrement()` | IMPLEMENTED（实测：注入负控 7/7 变红）|
| AC-2 | 给定需求变更（id / 内容哈希变化），沿图定位关联 TestCase/Script/Run/Evidence，输出影响集合 | §5 / `assessImpact()`・`assessChanges()` | IMPLEMENTED（实测：真实仓库 FR-015 影响集合 21 测试/3 脚本/29 run/29 证据）|
| AC-3 | 受影响测试标 `review-required`（状态字段，不自动改测试代码） | §5.3 | IMPLEMENTED（UT-ATS309-040/058；变异 M1 有判别力）|
| AC-4 | 可接线的 HTTP handler（不改 `server/index.mjs`，集成者挂路由） | §6 / `createImpactHandler()` | IMPLEMENTED（IT 13/13，模块级 handler 真实 HTTP；挂载后的 Bridge 进程路由未实测，见 §8）|
| AC-5 | 变异负控：去掉 review-required 标记必须变红；增量校验漏掉悬空引用必须变红；影响传播断链必须变红 | §7 | IMPLEMENTED（变异 6/6 被捕捉）|

实现与实测数字见 §9；每条数字对应 `docs/evidence/ATS-309/` 的一份日志。

---

## 2. 为什么 ATS-307 的图还不够

ATS-307 交付的图回答「链走到哪了」（`traceRequirement`）与「这条证据验的
是哪条要件」（`traceEvidence`）。它每次**全量重建**，且不回答两个问题：

1. **这次变更把图改坏了吗？** 删除一个 TestCase 节点后，指向它的 `covers`
   边成了悬空引用；手工补边可能造出环或重复边。全量重建会把这些错误
   **静默修掉**（builder 用 Map 去重、只连存在的节点），于是错误从未被
   报告。增量校验必须在**变更后的数据**上检查，而不是在重建后的数据上。
2. **需求变了，哪些测试要重审？** RTM 行改了内容（标题/状态/设计锚/测试
   列表），受影响的测试集合是沿边可达的 TestCase/Script/Run/Evidence。
   矩阵只能给「这行有哪些测试」，给不出「这些测试的脚本、执行与证据
   分别是谁」，更给不出「内容没变就不必重审」的判定。

## 3. 变更的表示：closed 的 op 词汇

增量变更是一个**操作列表**，每个操作是闭集里的一种：

| op | 参数 | 语义 |
|---|---|---|
| `add-node` | `kind, key, data?` | 新增节点（uid 由 `nodeUid(kind,key)` 派生）|
| `remove-node` | `kind, key` | 删除节点。**不级联删边**——留下的悬空边正是校验要抓的 |
| `update-node` | `kind, key, data` | 合并属性（含 `contentHash`）。kind/uid 不可改 |
| `add-edge` | `from:{kind,key}, to:{kind,key}, type, provenance?, data?` | 追加边。**不去重**——重复边由校验报告 |
| `remove-edge` | `from:{kind,key}, to:{kind,key}, type` | 删除该三元组的全部边 |

规则：

* `applyChanges(graph, changes)` 是**纯函数**：不改动输入图，返回新图。
  未知 op 抛 `IMPACT_UNKNOWN_OP`；未知 kind 抛 `IMPACT_UNKNOWN_KIND`；
  未知 edge type 抛 `IMPACT_UNKNOWN_EDGE_TYPE`。
* **不静默修复。** `add-edge` 指向不存在的节点时照样建边（uid 可派生），
  让校验把它报成悬空引用；`remove-node` 不顺手删边。修复是另一个工具
  的事，静默修复的工具是说谎的工具（与 ATS-308 同一条纪律）。
* `chains` 字段沿用输入图的（它是 builder 的派生物）；影响评估**只走
  nodes/edges**，不读 chains，所以增量后的评估不受陈旧 chains 影响。

### 3.1 需求内容哈希

`model.mjs` 新增纯函数 `requirementContentHash({title,status,design,tests})`
（规范化 JSON 的 SHA-256，全 64 hex）。builder 在 requirement 节点上挂
`contentHash`，输入是 RTM 行的这四个字段——**内容**变了指的是这四个字段
变了，不是文件 mtime 变了。`update-node` 不替调用方重算哈希：调用方用
同一个纯函数算出新哈希放进 `data.contentHash`，两处永远同一方言。

## 4. 增量关系校验：`validateIncrement(before, after)`

返回 `{ok, issues, delta, summary}`。

* `delta = diffGraphs(before, after)`：按 uid 对比，
  `{addedNodes, removedNodes, modifiedNodes, addedEdges, removedEdges}`
  （modified = 同 uid 但规范化 JSON 不同）。
* `issues` 是结构化清单，每条 `{kind, detail, ...ids, introduced}`：

| kind | 判定 |
|---|---|
| `dangling-reference` | after 中存在边，其 from/to 不在 nodes 里 |
| `cycle` | after 的有向环（复用 builder 的三色 DFS `findCycles`）|
| `duplicate-edge` | after 中同一 `(from,to,type)` 三元组出现多条边 |
| `version-mismatch` | ① `after.version !== TRACEABILITY_GRAPH_VERSION`；② 边声明了端点哈希（`fromHash`/`toHash`）而对应节点的 `contentHash` 与之不符 |

* `introduced`：问题涉及的 uid 是否落在本次 delta 的触碰集里。既有问题
  照样报告（`introduced:false`），但读者能分辨「这次改坏的」与「本来就
  坏的」。**ok 对全部问题负责**，不只对新增问题负责。
* `summary`：`{issues, introduced, byKind}`。

校验是纯函数，不写任何文件。

## 5. 变更影响评估

### 5.1 单需求评估：`assessImpact(view, {requirement, hash})`

沿边前向遍历（不读 chains，见 §3）：

```
requirement --designs--> design --covers(edge.requirement===req.uid)--> testcase
testcase --implemented--> script
testcase --attempted--> run --archived--> evidence
```

* `covers` 边的行级绑定（ATS-307 §3.4）是精度所在：共享设计锚不会把
  别的要件行的测试拉进影响集合。无绑定的 covers 边（RTM 幽灵测试）仅当
  该设计锚只属于这一个要件时纳入。
* `hash` 给定且等于节点 `contentHash` → `changed:false`，影响集合为空
  （内容没变就不必重审）。`hash` 缺省 → 保守视为已变更
  （`reason:'content-hash-not-provided'`）。
* 找不到要件 → `{found:false, reason}`，不返回读起来像「没有影响」的
  空集合。

### 5.2 变更集评估：`assessChanges({before, after, requirement, hash})`

变更判定按事实分类：`requirement-added` / `requirement-removed` /
`content-changed`（contentHash 不同）/ `links-changed`（delta 触碰了该
要件链上的边）/ `content-and-links-changed` / 无变更。被删除的要件在
**before** 图上评估——它关联过的测试恰恰是最需要重审的。

### 5.3 `review-required` 是状态，不是修改

影响集合中每个 testcase 条目带 `reviewStatus:'review-required'` 与
`reasons[]`；scripts/runs/evidence 列出但不带标记（重审的对象是测试）。
**评估不写入图、不写入 state、不碰测试代码**——与 ATS-308 的只读导入
同一条纪律。标记的消除是人工评审的动作，不属本票。

## 6. HTTP 接线（本票不改 `server/index.mjs`）

`createImpactHandler({store, root})` 返回 `async (req,res)=>boolean`：
路径命中返回 true（已应答），未命中返回 false（交回既有路由）。集成者
在 `/api/` 会话令牌门禁**之后**挂：

```js
const impact = createImpactHandler({ store, root: ROOT });
// 在 try 块内、既有路由之前：
if (await impact(req, res)) return;
```

| 路由 | 方法 | 参数 | 应答 |
|---|---|---|---|
| `/api/impact` | GET | `requirement`（必填）、`hash`（可选） | 200 影响集合；缺 requirement → 400 `REQUIREMENT_REQUIRED` |
| `/api/impact/validate` | POST | body `{changes:[...]}` | 200 `{ok,issues,delta,summary}` |
| `/api/impact/assess` | POST | body `{requirement, changes?, hash?}` | 200 变更集评估 |

错误码：`INVALID_REQUEST_BODY`（JSON 坏）、`IMPACT_CHANGES_REQUIRED`、
`IMPACT_BODY_TOO_LARGE`（body 上限 1 MiB）、`IMPACT_UNKNOWN_OP` /
`IMPACT_UNKNOWN_KIND` / `IMPACT_UNKNOWN_EDGE_TYPE`（400）、
`METHOD_NOT_ALLOWED`（405）、`IMPACT_INTERNAL_ERROR`（500，**不回显内部
消息与绝对路径**——脱敏）。响应头与既有 `respond()` 一致
（no-store / nosniff / JSON UTF-8）。端口一律「默认端口（ATS_PORT）」，
本票文件不含端口字面量。

## 7. 变异负控（判别力）

`tests/ats309-impact-mutation.test.mjs`：把 `impact.mjs` 复制到临时目录
做单点变异（相对 import 重写为真实模块的绝对 URL），断言**变异体的
性质消失、真实模块的性质仍在**：

| 変異 | 内容 | 必须变红的性质 |
|---|---|---|
| M1 | 去掉 `review-required` 标记 | 受影响测试带标记 |
| M2 | 校验跳过悬空引用 | 悬空边被报告 |
| M3 | 影响传播断链（不走 `implemented` 边）| 影响集合含脚本 |
| M4 | 校验跳过重复边 | 重复边被报告 |
| M5 | 校验跳过环 | 环被报告 |
| M6 | 内容变更判定致盲 | 变更集评估仍判 content-changed 并标记 |

另有 `tools/ats309-probes/probe-negative-control.mjs`：在夹具图上逐条
注入缺陷（悬空/重复/环/版本失配/删除要件），断言校验与评估**每一条都
抓得到**，输出 `controls red: N / N`。

## 8. 本交付不做的事（边界）

1. **不改 `server/index.mjs`**（泳道 B 独占）；handler 由集成者挂路由。
2. **不自动改测试代码 / 不自动消除标记**；`review-required` 的解除属
   人工评审流程（ATS-210 的评审门禁是既有机制，本票不接线到它）。
3. **不做 UI**（ATS-310 领域）。
4. `chains` 不增量重算（builder 的派生物）；评估走边，不受影响。
5. 版本失配校验只覆盖图 schema 版本与边端点哈希声明；RTM 行文本与
   需求文档正文的语义漂移不在本票（ATS-308 的引用校验领域）。

## 9. 实测（`docs/evidence/ATS-309/`，commit 锚点见各日志头）

| 項目 | 実測値 | ログ |
|---|---|---|
| UT（校验规则/影响传播/op 词汇/纯函数性） | **32 / 32** | `01-node-test-impact-ut.log` |
| IT（模块级 API 全链，真实 HTTP：导入夹具→变更需求→影响集合+标记→问题清单） | **13 / 13** | `02-node-test-impact-it.log` |
| 变异负控（M1 去标记 / M2 漏悬空 / M3 断链 / M4 漏重复 / M5 漏环 / M6 盲内容变更） | **6 / 6 被捕捉** | `03-node-test-impact-mutation.log` |
| 真实仓库演示探针（FR-015） | 影响集合 **21 测试 / 3 脚本 / 29 run / 29 证据**；持当前哈希→`changed:false`；内容/链接变更分类正确 | `04-probe-impact.log` |
| 注入负控（悬空/重复/环/版本失配×2/标记/删除要件） | **controls red: 7 / 7** | `05-probe-negative-control.log` |
| ats307 回归（本票扩展的图） | **49 / 49** | `06-node-test-ats307-regression.log` |
| WBS 更新器副本自验 | 两遍字节一致；与 ats218 更新器双序共存字节一致；总览派生值与表一致（ATS-309 行=已完成/1/0） | `07-wbs-update.log` |

演示探针采集时的真实图规模：节点 1470、边 27202、链 49（该数字是**采集
commit 的树**的函数，别的泳道增删测试后会移动；日志头的 commit 锚点
是它的树依附）。真实图增量自校验 **0 问题**（悬空 0、环 0、重复 0、
版本失配 0）。

## 10. 実装の位置

| ファイル | 役割 |
|---|---|
| `server/traceability/impact.mjs` | 变更 op、diff、增量校验、影响评估、HTTP handler |
| `server/traceability/model.mjs` | `requirementContentHash()`（新增，纯函数）|
| `server/traceability/builder.mjs` | requirement 节点挂 `contentHash`（新增字段）|
| `tests/ats309-impact.test.mjs` | UT |
| `tests/ats309-impact-it.test.mjs` | IT（模块级 API 全链，真实 HTTP）|
| `tests/ats309-impact-mutation.test.mjs` | 变异负控 |
| `tools/ats309-probes/` | 演示探针、负控注入、证据采集 |
| `tools/update_wbs_ats309.py` | WBS 更新器（surgical XML patch，只写副本自验）|

## 11. 関連文書

* `docs/33-TRACEABILITY-GRAPH.md`（ATS-307）— 图模型与两向 walk
* `docs/35-DESIGN-IMPORT.md`（ATS-308）— 只读导入与引用校验
* `docs/02-REQUIREMENTS.md` FR-026 — 图谱血缘与影响分析