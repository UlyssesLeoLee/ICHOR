# ATS-411 失败诊断工作台（置信度与人工定性）设计书

- WBS：ATS-411 ｜ 阶段 / 目标版本：S4 / v0.4.0 ｜ 工作流：Agent ｜ 主责：AI ｜ 估算：5 人日
- 关联要件：FR-025（AI 诊断：失败归类、差异建议，**不能**自动修改断言或提交）
- 前置依赖：ATS-410（失败归因内核，`server/ai/triage.mjs`，triage/v1）——已交付（待审核）
- 实现载体：`server/ai/diagnosis.mjs`（诊断内核 + 可接线 HTTP 路由）、
  `server/ai/triage.mjs`（小幅扩展：`triageScope()`）、
  `apps/studio/app/components/DiagnosisPanel.tsx`（诊断工作台组件）
- 验收标准（WBS 原文）：**可标误报/复现/需开发修复；不自动改期望值。**
- 交付形态：**组件与 handler 以导出交付，集成者接线**——本任务不改
  `server/index.mjs` 与 `apps/studio/app/page.tsx`（泳道 B 独占）。

## 0. 交付范围与边界

| 属于 ATS-411（本次实现） | 不属于 ATS-411 |
|---|---|
| 对 Triage 归因结果的**结构化置信度**（输入→分级+理由，可复算） | 用真实模型产出置信度（归因内核本身就是确定性的，置信度同样确定性） |
| **人工定性状态机**：pending → 误报/复现/需开发修复 | 自动定性（定性**只能**由人发起，带操作者） |
| 定性的**撤销与改判**，全程留痕 | 修改测试期望值 / 断言 / 提交（任何路径都禁止，代码层+负控守护） |
| **审计日志**：每次定性带操作者、时间、理由、证据引用 | 审计的外部防篡改（与 ATS-402 外传审计同一边界：追加式，不宣称 WORM） |
| 可接线的 HTTP 路由导出 + 诊断工作台组件导出 | 路由挂载与页面接线（集成者/泳道 B） |

## 1. 置信度：结构化、可复算，不是黑盒断言

Triage 的 `finding.confidence` 是**分类自带的常量**（script 0.7 / product 0.5 /
environment 0.8 / undetermined 0.2）。它回答「这类判据通常有多可靠」，不回答
「**这一条**结论的证据有多充分」。ATS-411 在其上叠加一个**透明的加权评估**：

```
assessConfidence(finding, { comparableHistory, evidenceIntact, history })
```

四个输入、五个因子，权重之和恒为 1，每个因子带人读理由：

| 因子 | 权重 | 取值规则 | 理由必须说明 |
|---|---|---|---|
| `triage-base` | 0.35 | 取 `finding.confidence` 原值 | 分类判据本身的可靠度 |
| `evidence-sufficiency` | 0.25 | run/case/commit 三类证据引用中**实际在场**的比例（0、1/3、2/3、1） | 缺哪一类引用 |
| `suspect-match` | 0.20 | 结论与可疑变更的**匹配度**：script→有可疑变更=1；product→有可比历史且无可疑变更=1；environment→失败种类是 timeout/network=1；undetermined→0 | 匹配/不匹配的具体原因 |
| `history-stability` | 0.10 | 注入的历史统计 `history={runs,flaky}`：`1-flaky/runs`；无统计时取中性 0.5 | flaky 率高会削弱「稳定归因」的可信度；无统计时**明说**没有统计 |
| `evidence-integrity` | 0.10 | ATS-209 校验结果：true→1，false→0，未知→0.5 | 证据是否通过完整性校验；未知时明说 |

分级（闭集）：`score >= 0.8 → high`；`score >= 0.5 → medium`；否则 `low`。
输出 `{ score, level, factors:[{name,weight,value,reason}], basis }`。

三条硬性质（都有测试承重）：

1. **确定性**：同一输入必得同一输出（纯函数，无随机、无时钟、无网络）。
2. **不黑盒**：每个因子的权重、取值、理由都在输出里，读者能自己重算加权和。
3. **不改分类**：置信度是**叠加层**，绝不改写 Triage 的 category——与 ATS-410
   「模型增强不参与决定分类」同一条纪律。

`history` 统计由**注入的** `historyStats(caseKey)` 提供（平台侧可从运行历史算）；
未注入时因子取中性值并**在理由里写明没有统计**，不装作有。

## 2. 人工定性状态机

状态闭集：`pending`（未定性）、`false-positive`（误报）、`reproducible`（复现）、
`needs-dev-fix`（需开发修复）。**定性只能由人发起**：每次迁移必须带
`operator`（操作者）、`reason`（理由）、`evidenceRefs`（证据引用，≥1 条）。

| 当前态 | 动作 | 目标态 | 说明 |
|---|---|---|---|
| pending | classify | 三态之一 | 首次定性 |
| 三态之一 | reclassify | **另一个**定性态 | 改判；目标与当前相同→拒绝（先撤销再定性，或直接改判为别的） |
| 三态之一 | revoke | pending | 撤销定性 |
| pending | revoke | — | **拒绝**（没有什么可撤销） |
| 任意 | 未知状态/动作 | — | **拒绝**（封闭集合） |

非法迁移一律报 `DIAGNOSIS_TRANSITION_INVALID`，**不静默吞掉**。

### 2.1 审计日志是状态的唯一来源

工作台**不维护独立的可变状态**：当前定性 = 对审计日志的**重放**（replay）。
每次迁移先构造审计条目、**成功追加**后才算生效；追加失败（`appendAudit` 抛错）
→ 报 `DIAGNOSIS_AUDIT_UNAVAILABLE`，状态**不变**。因此：

- **无审计的定性在结构上不存在**——没有追加成功的条目，就没有新状态。
- 撤销/改判不删除旧条目：历史全量保留，`from→to` 逐条可查。
- 重启后重放同一份日志得到同一状态（IT 实测）。

审计条目（追加式，只增不改不删）：

```jsonc
{
  "seq": 1,                       // 重放序号（读侧推导）
  "id": "diag_…",                 // 条目 id（注入的 newId，缺省 randomUUID）
  "at": "2026-12-19T…Z",          // 时间（注入的 now，缺省系统时钟）
  "runId": "run_1_…",
  "caseKey": "…",                 // 与 Triage 同一口径（testKeyOf）
  "action": "classify|reclassify|revoke",
  "from": "pending|…", "to": "…",
  "operator": "…",                // 必填，非空
  "reason": "…",                  // 必填，非空
  "evidenceRefs": [ … ]           // ≥1 条，形状与 Triage 的证据引用一致
}
```

证据引用复用 `triage.mjs` 的 `evidenceRef()` 校验（kind/ref/digest/detail、
拒绝绝对路径）；`run` 引用必须落在本次诊断的运行内、`case` 引用必须是被定性
的那个用例——范围校验用新增的 `triageScope(report)`（见 §5）。

审计的**持久化由注入的** `appendAudit(entry)` / `readAudit()` 提供（与 Triage
注入 `readRun`/`gitChanged` 同一风格）。内核自己不 import `node:fs`、不 spawn
进程。集成者接一个 JSONL 追加式落盘即可（§6 给接线样例）；追加式日志与
ATS-402 外传审计同一边界：**不宣称 WORM / 外部防篡改**。

## 3. 硬约束：任何路径都不得自动修改期望值

FR-025 的「不能自动修改断言」在本任务落成**三层**，每层带负控：

1. **结构层**：`diagnosis.mjs` 与 `triage.mjs` 一样**零写入路径**——不 import
   `node:fs` / `node:child_process`，不 fetch。审计落盘由注入函数承担。
   静态检查守护（仿 `probe-triage-boundary.mjs`，带「坏副本必须变红」负控）。
2. **请求层**：定性/撤销请求携带任何「改期望值」字段
   （`expected` / `expectedValue` / `newExpected` / `assertion` / `assertions` /
   `patch` / `source` / `fileContent`）→ 一律拒绝
   `DIAGNOSIS_EXPECTED_WRITE_FORBIDDEN`。变异负控：从副本里删掉这道闸，
   同样的载荷就被接受——证明闸门承重。
3. **运行层**：一次完整的「诊断→定性→撤销→改判」之后，夹具的测试脚本文件
   与状态文件**逐字节不变**（IT 实测）；组件源码不含任何写期望值的调用
   （静态断言，带负控）。

## 4. HTTP 面（导出可接线，不改 server/index.mjs）

`createDiagnosisRouter({ workbench })` 返回
`async route({ method, path, query, body }) → { status, payload } | null`
（null = 不是本模块的路由，交回既有分发）。错误在路由内按码表映射
（`DIAGNOSIS_*`：NOT_FOUND→404、AUDIT_UNAVAILABLE→503、其余 400；
`TRIAGE_*` 透传沿用 ATS-410 口径），**不需要**改 index.mjs 的错误处理器。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/ai/diagnosis/contract` | 契约：状态闭集、迁移表、置信度因子与权重、写策略 |
| POST | `/api/ai/diagnosis` | 对一次运行做诊断（内部调 Triage）+ 逐条置信度。**只读** |
| POST | `/api/ai/diagnosis/verdict` | 人工定性/改判：`{runId, caseKey, verdict, operator, reason, evidenceRefs}` |
| POST | `/api/ai/diagnosis/revoke` | 撤销定性：`{runId, caseKey, operator, reason, evidenceRefs}` |
| GET | `/api/ai/diagnosis/state?runId=…` | 当前定性（审计重放结果） |
| GET | `/api/ai/diagnosis/audit?runId=…&caseKey=…` | 审计历史（只读，全量留痕） |

会话鉴权（`X-ATS-Token`）由 Bridge 既有中间件承担，路由本身不做鉴权——
与 index.mjs 里其他路由同一分工。端口一律「默认端口（ATS_PORT）」，
文档与代码不出现端口字面量。

## 5. triage.mjs 的扩展（小幅，只增不改）

新增导出 `triageScope(report)`：从归因报告推导 `{ runIds, caseKeys }`，
供诊断层做定性证据引用的范围校验。既有导出与行为**逐字不变**
（回归：`tests/triage.test.mjs` + `tests/triage-api.test.mjs` 全绿）。

## 6. 集成者接线说明

Bridge（泳道 B，`server/index.mjs`）：

```js
import { createDiagnosisWorkbench, createDiagnosisRouter } from './ai/diagnosis.mjs';
const diagnosisWorkbench = createDiagnosisWorkbench({
  triageEngine,                                  // 既有 ATS-410 引擎
  appendAudit: (e) => fs.appendFileSync(path.join(DATA_DIR, 'diagnosis-audit.jsonl'), JSON.stringify(e) + '\n'),
  readAudit: () => fs.existsSync(p) ? fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map(JSON.parse) : [],
  historyStats: (caseKey) => /* 可选：从运行历史统计 {runs, flaky} */,
});
const diagnosisRoute = createDiagnosisRouter({ workbench: diagnosisWorkbench });
// 在既有分发链里（triage 路由之后）：
const d = await diagnosisRoute({ method: req.method, path: p, query: Object.fromEntries(url.searchParams), body: req.method === 'POST' ? await body(req) : null });
if (d) return respond(res, d.status, d.payload);
```

Studio（泳道 B，`page.tsx`）：

```tsx
import DiagnosisPanel from './components/DiagnosisPanel';
// 在运行详情/质量视图里：
<DiagnosisPanel runId={runDetail.id} baselineRunId={baselineId ?? undefined} />
```

组件 props：`{ runId, baselineRunId?, operator? }`。组件内部用既有
`lib/api.ts` 的 `api()` 访问上述路由；操作者可在面板内输入（缺省取 props）。

## 7. 诊断工作台组件（DiagnosisPanel.tsx）

- **置信度展示**：分级徽标（高/中/低）+ 分值 + 因子明细（权重、取值、理由），
  证据引用列表可核对（kind/ref/digest）。
- **三态定性按钮**：误报 / 复现 / 需开发修复；已定性后点另一态即改判，
  「撤销定性」回到 pending。理由输入（必填）与操作者输入（必填）。
- **审计历史**：逐条显示 时间/操作者/动作/from→to/理由/证据引用。
- **不做的事**：不渲染任何「修改期望值」入口，不发送任何期望值字段，
  不直接写文件。组件静态断言守护（带负控）。

## 8. 测试与证据计划

| 文件 | 覆盖 |
|---|---|
| `tests/ats411-confidence.test.mjs` | UT：置信度规则（确定性、权重和=1、分级阈值、flaky 影响、缺证据降分、不改分类） |
| `tests/ats411-verdict.test.mjs` | UT：状态机（合法/非法迁移）、审计（必填字段、留痕、重放、追加失败不落状态）、期望值载荷拒绝、triageScope |
| `tests/ats411-diagnosis-it.test.mjs` | IT：模块级全链（真实 HTTP + JSONL 审计落盘）：triage→诊断→定性→审计可查；重启重放；只读证明；拒绝路径 |
| `tests/ats411-panel.test.mjs` | 组件静态断言（三态按钮/理由必填/审计历史/置信度展示/无写期望值路径/无端口字面量）+ 内核零写入静态检查，均带负控 |
| `tests/ats411-mutation.test.mjs` | 变异负控：删期望值闸→变红；无审计定性→变红；非法迁移闸→变红（副本变异，真树不动） |
| 回归 | `tests/triage.test.mjs` + `tests/triage-api.test.mjs`（ATS-410 口径） |

证据落 `docs/evidence/ATS-411/`（日志头带 commit 锚点 + node/platform；
不产校验和日志）。WBS 更新器 `tools/update_wbs_ats411.py` 仿
`update_wbs_ats218.py` 的 surgical XML patch：数字从已提交日志读、缺则拒写、
`wbs_common.totals()` 派生总览、幂等/任意顺序不降级、`--xlsx` 副本自验。

## 9. ST 边界（如实记录）

- **组件级 ST 未验证**：本机无浏览器自动化环境可用于本泳道（仓库无
  node_modules，不装依赖），组件只交付**静态断言**；真实浏览器里的渲染、
  点击与键盘流未实测。复现步骤：集成者接线后 `npm start`（默认端口 ATS_PORT），
  打开运行详情 → 诊断面板 → 输入操作者/理由 → 点三态按钮 → 核对审计历史。
- **真实 Bridge 端到端未验证**：路由未挂载（泳道 B 独占 index.mjs），
  IT 在模块级 HTTP 服务器上全链实测；挂载后的端到端属集成者验证。
- 因此状态建议「待审核」，T 列注记上述未验证项。