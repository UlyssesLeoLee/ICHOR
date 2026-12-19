# 60｜ATS-405 Generator：TestIntent → Playwright 草稿（设计）

- 任务：ATS-405（S4 / v0.4.0 / Agent / P1 / 7 人日）
- 验收（WBS 原文）：**草稿不覆盖已有代码；可复现来源/Prompt/模型信息。**
- 前置：ATS-404（Planner，已完成，`server/ai/planner.mjs` 产出结构化 TestIntent，
  `executable=false`，带需求证据引用）；ATS-403（provider 抽象，只读复用）。
- 探针：`tools/ats405-probes/probe-generator.mjs` **8/8 PASS**（见
  `docs/evidence/ATS-405/PROBE.md`，commit `9dbc058`），放行实施。
- 交付物：`server/ai/generator.mjs` + `tests/ats405-*.test.mjs` + 本设计 + 证据目录。
- 泳道纪律：只新增 `server/ai/generator.mjs` 与自己的测试/文档/证据/工具面；
  **不改** `server/ai/` 其余文件、`server/index.mjs`（handler 导出，接线属集成者）。

## 1. 问题与立场

Generator 把一份**已校验的 TestIntent** 映射为 Playwright 草稿脚本。三条硬边界：

1. **草稿不覆盖已有代码。** 草稿只写入调用方显式给出的**候选目录**
   （candidateDir），文件名固定为 `<intentId>.spec.mjs.draft`；写入用
   `flag:'wx'`（存在即失败），目标已存在报结构化错误
   `GENERATOR_TARGET_EXISTS`，已有文件一个字节都不变。文件名白名单
   （`^ti_[0-9a-f]{24}\.spec\.mjs\.draft$`）杜绝借 writeDraft 写任意路径
   （如 `core.mjs`、真实 `*.spec.mjs`）。
2. **可复现溯源。** 每份草稿携带 provenance：来源 TestIntent id 与实质摘要
   （`digestOfTestIntent`）、输入哈希（意图实质+需求列表的规范 JSON SHA-256，
   `createdAt` 除外）、模板版本、Prompt 版本与 Prompt SHA-256、
   provider/模型信息（确定性路径**如实**标 `kind:'deterministic'`，注入路径
   标 `kind:'model'` 并带 `describe().model`）。溯源以 JSON 注释嵌入文件头，
   读者可解析并逐项复算。溯源缺失/篡改报
   `GENERATOR_PROVENANCE_REQUIRED` / `GENERATOR_PROVENANCE_INVALID`，不静默补造。
3. **草稿默认不可执行。** 三道闸：
   - 文件后缀 `.spec.mjs.draft` 不匹配 Playwright 默认 testMatch（不被收集），
     node 也拒载未知后缀（探针 P6/P8 实测）；
   - 文件顶部**无条件执行守卫**：`throw new Error('GENERATOR_DRAFT_NOT_EXECUTABLE: …')`
     先于任何测试代码触发（正文用动态 `await import('@playwright/test')`，
     避免静态 import 提升绕过守卫）——即使有人改名 `.mjs` 直跑也被拒绝；
   - 模块级 `executeDraft()` **永远拒绝**（与 planner 的 `executeTestIntent()`
     同一立场），把「直接执行草稿」变成结构化错误。
   落地必须走后续审批链（ATS-408 未交付前本模块只提供**提案**）；正文用例
   全部是 `test.fixme(true, …)` 占位，不含任何真实断言实现。

## 2. 走既有 provider 抽象（ATS-403），不另起炉灶

```
createGenerator({ provider?, now? })
  └─ createFallbackChain({ providers: [provider ?? createLocalGeneratorProvider()] })
       └─ complete(统一请求) → 草稿正文 → assembleDraft()（守卫+溯源头）→ validateDraft()
```

- 统一请求：`role:'generator'`、`outputKind:'playwright-draft'`、
  `instructions = GENERATOR_PROMPT`（版本化常量）、
  `inputs:[{ kind:'test-intent', ref:intent.id, digest:digestOfTestIntent(intent),
  content:JSON.stringify(intent) }]`。
- **默认本地确定性 provider**（`createLocalGeneratorProvider()`，id
  `generator-local-deterministic`）：纯内存、零 I/O、零网络；同一份意图必然
  得到同一份正文（探针 P1–P3 实测 fetch 计数 0）。
- **注入路径**：`createAiProvider({ protocol, transport })` 走真实协议翻译与
  回退链（IT 用 mock transport + 回环假端点，`freePort()`，无端口字面量）。
  provider 返回的只是**正文**；守卫与溯源由 assembleDraft 统一加盖，
  不信任模型输出自带溯源。
- 意图校验**复用** planner 的 `validateTestIntent`（证据齐全、
  `executable===false`），不复制一套校验逻辑。

## 3. 契约（`playwright-draft/v1`）

```jsonc
{
  "contract": "playwright-draft/v1",
  "id": "gd_<sha256(规范JSON{inputSha256,templateVersion,promptVersion,providerId})前24位>",
  "fileName": "<intent.id>.spec.mjs.draft",     // 确定性；同意图同文件名
  "code": "<完整文件文本：溯源头 + 守卫 + 正文>",
  "provenance": {
    "intentId": "ti_…",
    "intentDigest": "<digestOfTestIntent(intent)>",
    "inputSha256": "<sha256(canonicalJson({intent实质, requirements}))>",
    "templateVersion": "pw-draft-template/v1",
    "promptVersion": "generator-prompt/v1",
    "promptSha256": "<sha256(GENERATOR_PROMPT)>",
    "provider": { "id": "…", "kind": "deterministic|model", "model": "<string|null>" },
    "generatedAt": 1234567890123                 // 注入 now()；不参与任何哈希，
                                               // 亦不嵌入文件头（文件逐字节可复现）
  },
  "executable": false                            // 硬标记；validate 只接受 false
}
```

### 3.1 确定性模板映射（`renderPlaywrightDraft`，写死在代码里）

1. 正文首行 `const { test, expect } = await import('@playwright/test');`
   （动态 import，守卫先行）。
2. 前置条件逐条成注释；`test.describe(<JSON.stringify(title)>)` 包整组。
3. 每个步骤 → `test('步骤 N: <intent>')`；每个边界 → `test('边界: <condition>')`；
   每个负向用例 → `test('负向: <scenario>')`（`expected` 成注释）。
4. 每个用例体内：证据引用注释（requirementId + 原文片段 + sha256）+
   `test.fixme(true, 'ATS-405 草稿：待人工审批与实现（ATS-408）')`。
5. 所有进代码的意图文本一律 `JSON.stringify` 转义（引号/反斜杠/换行安全）。

同一份意图 + 同一个 provider → 同一份 `code`/`id`/`fileName`/溯源
（`generatedAt` 除外）。

### 3.2 校验（`validateDraft`）

| 检查 | 错误码 |
|---|---|
| 草稿必须是对象、contract 匹配 | `GENERATOR_REQUEST_INVALID` |
| `executable` 必须严格为 `false` | `GENERATOR_DRAFT_NOT_EXECUTABLE` |
| provenance 及必填字段齐全 | `GENERATOR_PROVENANCE_REQUIRED` |
| intentDigest/inputSha256/promptSha256 格式与复算一致、provider.kind 闭集 | `GENERATOR_PROVENANCE_INVALID` |
| fileName 必须等于 `<intentId>.spec.mjs.draft` 且匹配白名单 | `GENERATOR_TARGET_INVALID` |
| code 非空、含溯源头与执行守卫 | `GENERATOR_OUTPUT_INVALID` |

### 3.3 候选区写入（`writeDraft`）

- `candidateDir` 必须显式给出（`GENERATOR_CANDIDATE_DIR_REQUIRED`）；
  不存在则创建（只创建候选目录本身）。
- 先 `validateDraft`，再 `existsSync` 预检 + `flag:'wx'` 写入（双保险，
  EEXIST 竞态也报 `GENERATOR_TARGET_EXISTS`）。**拒绝而非另名**：同一意图
  只有一份候选，重复生成显式失败，不产生影子副本。
- 返回 `{ path, fileName, sha256, bytes }`；除该新文件外不写任何文件。

### 3.4 执行拒绝

`executeDraft(draft)`：**无条件**抛 `GENERATOR_DRAFT_NOT_EXECUTABLE`。
Generator 不 import 任何 runner；执行属平台侧审批链之后。

## 4. handler 导出（集成者接线，不改 server/index.mjs）

`createGeneratorHandler({ generator, candidateDir })` 返回
`(req,res)=>Promise<boolean>`（与 ATS-309 impact handler 同口径：处理了返回
true，路径不匹配返回 false；集成者在 `/api/` 会话闸门之后挂载）：

| 路由 | 语义 |
|---|---|
| `POST /api/generator/draft` `{intent, requirements}` | 只生成提案（不落盘），200 返回 draft |
| `POST /api/generator/candidates` `{intent, requirements}` | 生成并写入 candidateDir，200 返回 `{fileName, sha256, bytes, provenance}` |
| `GET /api/generator/contract` | 契约描述（无密钥/端点/本机路径） |

错误一律结构化码：客户端错误 400（PLANNER_* 透传）、目标已存在 409
`GENERATOR_TARGET_EXISTS`、方法不对 405；意外内部错误 500
`GENERATOR_INTERNAL_ERROR`（不回显内部消息与绝对路径）。请求体上限 1 MiB。

## 5. 测试与变异负控

- UT `tests/ats405-generator.test.mjs`：模板映射确定性与转义、溯源逐项复算、
  校验拒绝路径、候选写入/拒覆盖/文件名白名单、执行拒绝、契约描述。
- IT `tests/ats405-generator-it.test.mjs`：模块级全链——planner→generator
  确定性路径（实测 fetch 零调用）；注入 `createAiProvider`（mock transport /
  回环假端点，`freePort()`，默认端口（ATS_PORT）纪律，无端口字面量）；
  handler 真实 HTTP 全链；守卫直跑实测（spawn node）；已有测试树逐文件
  摘要不变（成功与失败路径都断言）。
- 变异负控 `tests/ats405-generator-mutation.test.mjs`（临时目录副本变异，
  源码不动；锚点替换前 `.replace(/\r\n/g,'\n')` 归一化）：
  - M1 `executeDraft` 不再拒绝 → 必须变红；
  - M2 覆盖保护被去掉（预检+wx 都没了）→ 已有代码被覆盖，必须变红；
  - M3 溯源校验被去掉 → 无溯源草稿被放行，必须变红；
  - M4 文件守卫被去掉 → 草稿在桩 runner 下直跑成功，必须变红；
  - M5 `executable` 翻转且校验放行 → 必须变红。

## 6. 明确不做（边界）

- 不调用真实模型服务（无凭据、无外网）；确定性映射是**语法级**模板规则，
  不声称语义级脚本合成。
- 不执行草稿、不改已有测试代码、不挂 Bridge 路由（handler 导出即交付面）。
- 审批链本身属 ATS-408；本模块的草稿在审批链交付前只是提案。
- 真实 Playwright/浏览器运行未验证（桩 `@playwright/test` 只用于负控）。