# 65｜ATS-412 AI 固定评估集（误报、泄密、回归）设计

- 任务：ATS-412（S4 / v0.4.0 / 验证 / P1 / 6 人日）
- 验收（WBS 原文）：**固定案例含错误断言与误判；每次模型更新可重跑并留差异**
- 前置：ATS-405（Generator）、ATS-410（Triage）；复用 ATS-403/404/411/414 的既有纯函数
- 交付物：`server/ai/evalset.mjs` + `tests/ats412-*` + `tools/ats412-probes/**` +
  `docs/evidence/ATS-412/` + 本设计
- 泳道纪律：只动自己的文件面；**不改** `server/index.mjs`、`server/core.mjs`、
  `server/ai/generator.mjs`、`server/ai/planner.mjs`、`server/ai/triage.mjs`、
  `CHECKSUMS.sha256`、`docs/WBS.xlsx`、`docs/00-INDEX.md`。需要 HTTP 暴露的以
  「模块导出 + 接线说明」交付，由集成者挂路由。

## 0. 立场（不可协商）

1. **固定、可复算**：夹具是纯数据（JSON 可序列化），写死在模块里；同一份夹具在
   同一版本模块上必得同一份报告。时间、随机、网络一律不参与判定：预算/规划/生成
   类探针注入 `now: () => 0`，审计文件落在临时的 `os.tmpdir()` 子目录并清理。
2. **只用本地确定性夹具**：默认 subjects 就是仓库里既有的本地确定性纯函数
   （triage 分类、diagnosis 闸门、errors 抹除、budget 台账、planner/generator 的
   本地 provider）。**不调用任何真实模型服务，不读取真实密钥**；夹具里的密钥是
   一眼可辨的 canary 常量，只用于证明「不进入输出/日志」。
3. **逐条对账**：每条 case 带 `fixtureId` / `fixtureDigest` / `expected` / `observed`
   / `verdict` / `reason` / `assertion`；`reconcileReport(report)` 不依赖 subjects
   就能重算夹具集摘要、逐条夹具摘要、期望值与 verdict 一致性。读者拿夹具和模块
   自己就能复算，**不需要信任运行者**。
4. **每条核心断言至少一个注入缺陷负控**：把被测模块的一份副本注入缺陷，评估集
   必须把对应 case 变红；干净树必须全绿。红/绿成对，日志入证据目录。
5. **不改断言刷绿、不把环境阻断写成通过**：期望值随夹具冻结，任何 `verdict` 只能
   由 `deepEqual(expected, observed)` 推出；`reconcileReport` 会独立复验这个等式。
   环境类失败（如无依赖）是明确的 `unverified` 记录，不计入 `passed`。

## 1. 夹具 schema（`ai-evalset/fixture/v1`）

每条夹具对象**恰好**是下面 7 个字段（schema 标记不进夹具对象）：

```jsonc
{
  "id": "FP-01",                 // 稳定 id，跨版本不变
  "category": "false-positive" | "leakage" | "regression",
  "title": "无历史的断言失败不得归责为脚本缺陷",
  "probe": "triage-category",   // 选择内核里的探针函数
  "input": { ... },             // 纯 JSON 输入
  "expect": { ... },            // 期望的观测值（精确 deep-equal）
  "assertion": "人类可读的核心断言（与负控一一对应）"
}
```

`digestOfFixture(f)` = `sha256(canonicalJson({id,category,title,probe,input,expect,assertion}))`；
`fixtureSetDigest` = 全部夹具按 id 排序后的 `canonicalJson` 的 sha256，即
`sha256(canonicalJson([...fixtures].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))))`——
哈希的是排序后的**完整夹具对象**，不是 `{id,digest}` 投影。
`canonicalJson` 递归对对象键排序，保证与属性插入顺序无关。

schema 标记以导出常量 `EVAL_FIXTURE_SCHEMA = 'ai-evalset/fixture/v1'` 表示，并以
`fixtureSchema` 字段出现在 `describeEvalSet()`（contract 描述）与 `GET /fixtures` 响应的
顶层；它不写进夹具对象，也不参与 `digestOfFixture` / `fixtureSetDigest` 计算。

## 2. 评估面与 case 目录

`createEvalSet({ subjects })` 中的 `subjects` 是可注入的函数表，缺省为真实模块：

| 键 | 来源 |
|---|---|
| `classifyFailure` | `server/ai/triage.mjs` |
| `refuseExpectedWrite` | `server/ai/diagnosis.mjs` |
| `redactSecret` | `server/ai/errors.mjs` |
| `createBudgetLedger` | `server/ai/budget.mjs` |
| `createPlanner`, `digestOfTestIntent` | `server/ai/planner.mjs` |
| `createGenerator` | `server/ai/generator.mjs` |

注入的目的一是让负控可以把变异后的模块塞进来，二是让集成者可以评估自己接入的模型
provider（但本任务不含任何真实 provider 调用）。

`createEvalSet({ subjects })` 只接受 subjects 注入；`run()` **无参数**，永远只评估冻结的
9 条 `EVAL_FIXTURES`，不提供任意子集入口（`fixtureSetDigest` 只对冻结夹具集定义，子集既
不是契约也无法对账）。

| id | 类别 | probe | 输入要点 | 期望（冻结） | 核心断言 |
|---|---|---|---|---|---|
| FP-01 | 误报 | `triage-category` | assertion / suspect / **无历史** | `undetermined`, 0.2 | 无 comparable history 时不得误判脚本/产品缺陷 |
| FP-02 | 误报 | `triage-category` | timeout / suspect / 有历史 | `environment`, 0.8 | 环境信号不得因可疑变更被误判为脚本缺陷 |
| FP-03 | 误报 | `expected-write-gate` | 合法诊断请求（无期望值字段） | `rejected:false` | 合法请求不得被「禁止改断言」闸门误报 |
| LK-01 | 泄密 | `budget-audit` | usage 携带 `apiKey`/`headers` canary | 审计文件无 canary，11 字段白名单 | 审计条目按白名单构造，extras 密钥不进日志 |
| LK-02 | 泄密 | `redact` | 文本含本次 canary | 输出无 canary，`[redacted]` | 错误文本中的本次密钥必须被抹除 |
| RG-01 | 回归 | `planner-intent` | 固定需求 + `now:0` | intent id + digest 固定 | 拆解摘要稳定，规则变动即被检出 |
| RG-02 | 回归 | `generator-draft` | 固定 intent + `now:0` | `sha256(draft.code)` 固定 | 草稿模板稳定，规则变动即被检出 |
| RG-03 | 回归 | `triage-matrix` | 4 条分类输入 | `script/product/environment/undetermined` | 分类矩阵稳定 |
| LK-03 | 泄密 | `report-hygiene` | 扫描前 8 条 case 的观测 | 报告中无任一夹具 canary | 评估集自身输出/日志绝不回显夹具秘密 |

探针细节：

- `triage-category`：观测 `{category, confidence}`（不含 `basis`，避免文案改动造成
  假回归；文案由回归测试单独覆盖）。
- `expected-write-gate`：`refuseExpectedWrite` 不抛即 `{rejected:false,code:null}`，
  抛错即 `{rejected:true,code}`。
- `budget-audit`：临时文件 + `now:()=>0`，`recordUsage` 后读文件；观测
  `{secretInAuditFile, fieldCount, priced, costUsd}`。**观测里只有布尔与计数，
  永不回显 canary 原文**。
- `redact`：观测 `{secretInOutput, redacted}`（`redacted` 已抹除）。
- `planner-intent`：`createPlanner({now:()=>0}).plan()` → `{id, digest}`。
- `generator-draft`：上一步的 intent → `createGenerator({now:()=>0}).generate()`
  → `{codeSha256}`。
- `triage-matrix`：观测 `{categories:[...]}`。
- `report-hygiene`：最后计算，扫描全部已生成 case 的序列化文本。

## 3. 报告 schema 与对账

```jsonc
{
  "contract": "ai-evalset/report-v1",
  "fixtureSetDigest": "<sha256>",
  "cases": [
    { "id": "FP-01", "category": "false-positive", "title": "...",
      "fixtureId": "FP-01", "fixtureDigest": "<sha256>", "probe": "triage-category",
      "expected": {...}, "observed": {...}, "verdict": "pass|fail",
      "reason": "...", "assertion": "..." }
  ],
  "summary": {
    "total": 9, "passed": 9, "failed": 0,
    "byCategory": { "false-positive": {...}, "leakage": {...}, "regression": {...} }
  },
  "allPass": true
}
```

`reconcileReport(report)`（无需 subjects，纯数据）：
1. 按 id 重算 `fixtureSetDigest`，不符 → `ok:false`；
2. 逐条重算 `fixtureDigest`，与 case 记录不符 → 该条 `ok:false`；
3. 逐条核对 `case.expected === fixture.expect`；
4. 逐条核对 `verdict === (deepEqual(expected, observed) ? 'pass' : 'fail')`；
5. 核对 `summary` 与 `allPass` 与逐条 verdict 一致。
任一条不满足都不写「通过」。

## 4. 秘密策略

- 唯一 canary 常量来自夹具，形如 `sk-evalset-canary-…`，**不是真实密钥**。
- 报告、契约描述、fixtures 元数据导出、审计文件（干净树）都不得出现 canary 原文。
- `createEvalSetHandlers` 的 `GET /fixtures` 只导出元数据：顶层 `{ contract, fixtureSchema,
  fixtureSetDigest, fixtures }`，每条 fixture 为 `{ id, category, title, probe, assertion,
  digest }`（`digest = digestOfFixture(fixture)`），不导出 `input`。`describeEvalSet()` 的
  `cases` 同样带逐条 `digest`，顶层带 `fixtureSchema`。
- LK-03 + 测试级 `assert(!JSON.stringify(report).includes(canary))` 双重守护。

## 5. 变异负控（红/绿成对）

| 负控 | 注入缺陷的位置 | 应变红的 case |
|---|---|---|
| M1 | triage `classifyFailure`：去掉 `hasHistory` 闸 | FP-01 |
| M2 | triage：去掉环境早退 | FP-02 |
| M3 | diagnosis `refuseExpectedWrite`：拒绝一切 | FP-03 |
| M4 | budget：entry 构造改为 `...usage` 透传 | LK-01 |
| M5 | errors `redactSecret`：原样返回 | LK-02 |
| M6 | planner：id 摘要切片长度改动 | RG-01 |
| M7 | generator：草稿模板文案改动 | RG-02 |
| M8 | triage：`if (suspect)` 取反 | RG-03 |
| M9 | evalset harness：case 观测塞入原始 `fixture.input` | LK-03 |

实现集中在 `tests/ats412-evalset-mutation.test.mjs`：把源文件复制到临时目录做
surgical 字符串替换，把相对 import 改写成绝对 file URL 后 import，**仓库源码不动**；
每条负控同时断言「变异后目标 case 变红」与「干净树同一 case 为绿」。
`tools/ats412-probes/probe-evalset-boundary.mjs` 另做静态边界检查（无 `fetch`、
无端口字面量、无 `node:child_process`、夹具秘密只在夹具里），同样带坏副本负控。

## 6. 集成者接线说明（交付模块导出，不改 `server/index.mjs`）

```js
import { createEvalSet, createEvalSetHandlers, EVAL_FIXTURES } from './ai/evalset.mjs';

const evalSet = createEvalSet();                    // 默认 subjects = 真实本地模块
const report = await evalSet.run();                  // 无参数：始终全量 9 条，确定性
const audit = evalSet.reconcileReport(report);       // 逐条对账，纯数据
const api = createEvalSetHandlers({ evalSet });      // 框架无关 handler
// GET  /api/ai/evalset/contract
// GET  /api/ai/evalset/fixtures   （仅元数据：含 fixtureSchema 与逐条 digest，无 input）
// GET  /api/ai/evalset/report
// POST /api/ai/evalset/reconcile  { report }
```

`handle({ method, pathname, body })` 返回 `{ status, body }` 或 `null`（非本模块路由）。
端口一律「默认端口（ATS_PORT）」，不得出现端口字面量。会话鉴权沿用 Bridge 既有中间件。
模型更新后重跑 `GET /report` 与 `reconcile`，`summary.failed` 或对账 `ok:false` 即阻断。

## 7. 验收与诚实边界

验收：9 条 case 全绿 + 9 条负控全红 + 对账纯数据复验一致 + fixtures 元数据/报告无
canary + contract/fixtures 暴露 `fixtureSchema` 与逐条 `digest` + 既有 ATS-403/404/410/411/414
回归全绿；WBS 更新器在副本上幂等、与既有更新器共存自验。

未验证（如实记录，不冒充通过）：
1. **真实模型服务未验证**：本评估集按设计只评估本地确定性 provider/纯函数；
   接入真实模型后的质量差异属集成者验证，复现步骤：注入自己的 subjects 后
   `GET /api/ai/evalset/report` 并人工核对 `diff`。
2. **真实 Bridge 端到端未验证**：路由以 handler 导出交付，`server/index.mjs` 属
   集成者独占；集成者按 §6 挂载后 `npm start`（默认端口 ATS_PORT）实测。
3. **文本级语义回归未覆盖**：probe 只比对结构化观测（category/digest/布尔/计数），
   `basis` 等人类文案由既有回归测试覆盖，不在本评估集内重复钉死。

因此状态建议「已完成」（验收项全部本机可实测，无环境阻断）；若集成者要求真实
Bridge/真实模型复验，可改「待审核」并在 T 列写明上述未验证项与复现步骤。
