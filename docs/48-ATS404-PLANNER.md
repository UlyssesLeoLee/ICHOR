# 48｜ATS-404 Planner：需求拆解、边界与负向用例（设计）

- 任务：ATS-404（S4 / v0.4.0 / Agent / P1 / 6 人日）
- 验收（WBS 原文）：**生成结构化 TestIntent，并标注原始需求证据；不能直接执行。**
- 前置：ATS-403（模型 API 适配层，已交付，待审核）。
- 交付物：`server/ai/planner.mjs` + `tests/ats404-*.test.mjs` + 本设计 + 证据目录。
- 泳道纪律：本任务只动 `server/ai/**`（除 `triage.mjs`）与自己的测试/文档/证据面；
  不改 `server/index.mjs`（Bridge 接线由集成者完成）。

## 1. 问题与立场

Planner 把「一段原始需求文本」拆成**结构化的测试意图（TestIntent）**：标题、前置、
步骤意图、边界条件、负向用例，并且**每一个意图元素都引用原始需求证据**
（`requirementId` + 原文片段 + SHA-256）。

两条硬边界，与 Triage（ATS-410）同一立场：

1. **不能直接执行。** TestIntent 带 `executable: false` 硬标记；Planner 模块
   没有任何执行路径——`executeTestIntent()` 是一个**永远拒绝**的执行入口，
   它存在的意义是把「直接执行」这条错误用法变成一个**结构化错误**
   （`PLANNER_INTENT_NOT_EXECUTABLE`），而不是让调用方自己去猜。
   意图要落地，必须先经 Generator／人工审批链路：`handoffForGenerator()`
   校验一份**绑定到意图摘要**的审批记录，返回交接描述符——它仍然不执行。
2. **没有证据的意图不是意图。** 每个步骤/边界/负向用例/前置都必须携带至少一条
   证据引用；引用必须**指得到**（requirementId 在本次输入里）、**对得上**
   （原文片段是该需求文本的子串）、**可复算**（SHA-256 与片段一致）。
   模型（或本地拆解器）漏标证据时**报错**，不静默补造。

## 2. 走既有 provider 抽象（ATS-403），不另起炉灶

Planner **不自带模型调用逻辑**。它接受一个 ATS-401/403 形状的 provider
（`{ id, complete(request, ctx) }`），并用 ATS-403 的 `createFallbackChain()`
编排——协议翻译、超时、错误分类、回退全部复用既有层：

```
createPlanner({ provider? })
  └─ createFallbackChain({ providers: [provider ?? 本地确定性 provider] })
       └─ complete(统一请求) → 草稿 JSON → assembleIntent() → validateTestIntent()
```

- **默认路径是本地确定性 provider**（`createLocalPlannerProvider()`）：纯内存、
  零 I/O、零网络，同一份需求必然得到同一份意图。仓库无 node_modules、
  本机无真实模型凭据，验收仍能全实测。
- **注入路径**：测试用 `createAiProvider({ protocol: 'openai-chat', transport })`
  注入 mock transport，或指向回环假端点（http 仅允许回环，ATS-403 已有校验），
  证明 Planner 与真实 provider 抽象兼容。**不发起任何真实外网调用。**
- 统一请求沿用 ATS-401 形状：`role: 'planner'`、`outputKind: 'test-intent'`、
  `instructions` 与 `inputs` 分列；每条需求是一个
  `{ kind: 'requirement', ref: requirementId, digest, content }` 输入。

## 3. TestIntent 契约（`test-intent/v1`）

```jsonc
{
  "contract": "test-intent/v1",
  "id": "ti_<sha256(需求规范JSON)前24位>",   // 确定性：同一份需求同一个 id
  "title": "…",                              // 第一条需求的首句
  "preconditions": [ { "text": "…", "derived": false, "evidenceRefs": […] } ],
  "steps":         [ { "order": 1, "intent": "…", "evidenceRefs": […] } ],
  "boundaries":    [ { "condition": "…", "derived": false, "evidenceRefs": […] } ],
  "negativeCases": [ { "scenario": "…", "expected": "…", "derived": true, "evidenceRefs": […] } ],
  "evidenceRefs":  [ { "requirementId": "REQ-1", "quote": "<原文全文>", "sha256": "<64hex>" } ],
  "executable": false,                        // 硬标记：validate 只接受 false
  "createdAt": 1234567890123
}
```

证据引用（元素级与顶层同构）：

```jsonc
{ "requirementId": "REQ-1", "quote": "<原文子串>", "sha256": "sha256(quote)" }
```

- `quote` 必须是该需求原文的**子串**（逐字，不做归一化改写）；
- `sha256` 是 `quote` 的 SHA-256（utf8），读者可自己复算；
- `derived: true` 表示该元素是从需求**推导**的（如空输入边界、违反约束的负向
  用例），推导文本不是原文，但它引用的证据片段仍是原文。

### 3.1 本地确定性拆解规则（可复现，写死在代码里）

1. 句子切分：按 `。！？!?；;\n` 切分并去空白；空句丢弃。
2. `title`：第一条需求的首句。
3. `steps`：每个句子一条步骤意图，保持原文与顺序。
4. `boundaries`：命中边界词（最多/最少/不超过/至少/上限/下限/范围/长度/为空/
   超时/边界/限制/以内/以上/以下/max/min/limit/between）的句子逐句成边界；
   **另为每条需求推导一条空输入边界**（引用该需求首句），保证边界集非空。
5. `negativeCases`：命中约束词（必须/不得/禁止/不允许/不能/拒绝/must/shall not/
   forbidden）的句子生成「违反该约束」负向用例；**另为每条需求推导一条
   「不满足首句」负向用例**，保证负向集非空。
6. `preconditions`：命中前置词（前提/前置/已登录/已注册/假设/给定/given）的句子；
   没有命中时推导一条通用前置（引用首句，`derived: true`）。

同一份输入 → 同一份输出（`createdAt` 除外，它由注入的 `now()` 决定）。

### 3.2 校验（`validateTestIntent`）

| 检查 | 错误码 |
|---|---|
| 意图必须是对象、四个元素数组齐全 | `PLANNER_REQUEST_INVALID` |
| `executable` 必须严格为 `false` | `PLANNER_INTENT_NOT_EXECUTABLE` |
| 每个元素至少一条证据引用 | `PLANNER_EVIDENCE_REQUIRED` |
| `requirementId` 不在本次需求里 | `PLANNER_EVIDENCE_NOT_FOUND` |
| `quote` 不是原文子串 / 为空 | `PLANNER_EVIDENCE_NOT_FOUND` |
| `sha256` 与复算值不一致 | `PLANNER_EVIDENCE_DIGEST_MISMATCH` |

### 3.3 执行拒绝与审批交接

- `executeTestIntent(intent)`：**无条件**抛 `PLANNER_INTENT_NOT_EXECUTABLE`。
  Planner 不 import 任何 runner/adapter，模块本身碰不到执行路径。
- `handoffForGenerator(intent, { approval, requirements })`：
  1. 先 `validateTestIntent`（证据齐全、`executable === false`）；
  2. 无审批 → `PLANNER_APPROVAL_REQUIRED`；
  3. 审批必须是 `{ approvedBy, approvedAt, intentId, intentDigest }`，且
     `intentId === intent.id`、`intentDigest === digestOfTestIntent(intent)`
     （摘要覆盖除 `createdAt` 外的全部实质字段）——不符 → `PLANNER_APPROVAL_INVALID`；
  4. 返回 `{ kind: 'generator-handoff', intent, approval, executable: false }`。
     **它只是交接描述符**：生成脚本属 Generator（后续任务），执行属平台侧。

## 4. 写边界

Planner **不写任何文件**（与 triage 同一口径）：不写缓存、不写意图落盘、
不 spawn 进程。意图持久化与 Bridge 路由属集成者/后续任务。IT 用
「调用前后目录清单与逐文件摘要一致」实测这条边界。

## 5. 测试与变异负控

- UT `tests/ats404-planner.test.mjs`：拆解确定性、证据可复算、校验拒绝路径、
  执行拒绝、审批交接、契约描述。
- IT `tests/ats404-planner-it.test.mjs`：模块级全链——
  本地确定性路径（实测全局 fetch 未被调用）；注入 `createAiProvider` +
  mock transport / 回环假端点（`freePort()`，无端口字面量）走完整
  协议翻译→传输→回退链；截断/坏 JSON 的失败路径；工作区不变。
- 变异负控 `tests/ats404-planner-mutation.test.mjs`（复制到临时目录变异，
  仓库源码不动）：
  - M1 执行入口不再拒绝（可直接执行）→ 必须变红；
  - M2 `executable` 标记被翻转且校验放行 → 必须变红；
  - M3 证据引用缺失被放行 → 必须变红；
  - M4 摘要校验被去掉（篡改片段被接受）→ 必须变红。

## 6. 明确不做（边界）

- 不调用真实模型服务（无凭据、无外网）；语义级需求理解属模型增强，
  本地拆解是**语法级**的确定性规则，不声称理解自然语言。
- 不生成可执行脚本（Generator 属后续任务）、不执行、不落盘。
- 不挂 Bridge 路由（不改 `server/index.mjs`）；模块级 API 即交付面。
- 需求文本的来源管理（需求库/追踪）属 ATS-307/309 面，本模块只收调用方传入的
  `{ requirementId, text }` 列表。