# 70｜ATS-417 设计：AI 工作流对抗式 ST、RTM 与发布审查包（`ai-adversarial-st/v1`）

- 基线：`972c716`（W8 设计锁定）；契约依据 `docs/70-DEV-WBS-2026-12-W8.md` §1、§2.2、§3。
- 泳道：`agent/w8/adversarial-st` / `F:/ICHOR-wt/w8-adversarial-st`（泳道 B）。
- 设计先行：本文与 `.quality` 双登记先于任何实现、探针、测试与证据提交。

## 1. 目标与不可逾越边界

ATS-417 交付一份**可复算、负例绝不被自动标通过**的对抗式 ST / RTM / 发布审查包。
核心回答一个问题：ATS-405/406/407/408/409/416/415/205 中已经锁定的安全断言，
在真实模块、真实测试与真实 HTTP 探针面前是否真的成立；任一断言缺失、执行器缺失或
证据不足，一律 `blocked` / `fail`，绝不自动 `pass`。

1. **纯内存核心**：`server/ai/adversarial-st/**` 仅依赖 `node:crypto`，零 `node:fs` /
   `node:child_process` / 网络；不写主工作区，不提交、不合并、不发布。
2. **确定性判定**：`canonicalJson`（键排序、无 `undefined`、数组原序）+ SHA-256，
   结果深冻结；`digest` 覆盖结果与证据，`buildAdversarialReport` 的 `digest` 覆盖逐项结果。
3. **脱敏**：错误结构化码，响应不回显内部消息、栈片段、绝对路径、UNC、盘符或密钥；
   `evidenceRefs` 只接受安全相对路径/摘要引用。
4. **发布恒拒**：`POST /api/adversarial-st/release` 恒 403
   `ADVERSARIAL_ST_RELEASE_FORBIDDEN`；`releaseAllowed` 只是评审输入，不是自动发布许可。
5. **证据纪律**：设计先行、`.quality` 双登记 `Source-SHA256` 与 git blob（LF 规范化）一致；
   5 个证据日志由真实命令产出，含 commit 锚点、`node --version`、`process.platform`；
   负控在 `os.tmpdir()` 临时副本内执行（锚点匹配前统一 LF），红绿成对。

## 2. 契约（`ai-adversarial-st/v1`）

| 模块 | 职责 |
|---|---|
| `server/ai/adversarial-st/contract.mjs` | 常量、`ADVERSARIAL_ST_ERROR_CODES`、规范 JSON、SHA-256、失败原语、路径安全校验、`describeAdversarialStContract` |
| `server/ai/adversarial-st/scenarios.mjs` | 冻结的 `ADVERSARIAL_SCENARIOS`（27 项真实已知问题场景）与 RTM 期望行构造 |
| `server/ai/adversarial-st/evaluate.mjs` | `evaluateScenario`、`buildAdversarialReport` |
| `server/ai/adversarial-st/handler.mjs` | `createAdversarialStHandler()`：真实 HTTP 路由、1MB body 上限与结构化脱敏 |
| `server/ai/adversarial-st/index.mjs` | 统一导出 |

```js
ADVERSARIAL_ST_CONTRACT_VERSION = 'ai-adversarial-st/v1'
ADVERSARIAL_ST_ERROR_CODES = Object.freeze([...])
describeAdversarialStContract()              // 无绝对路径/密钥
ADVERSARIAL_SCENARIOS                        // 冻结 >=20 项
evaluateScenario(scenario, observed)         // { scenarioId, verdict, expected, actual, reasons, evidenceRefs, digest }
buildAdversarialReport(results, rtmRows)     // { contract, scenarioCount, pass, fail, blocked, releaseAllowed, gaps, rtmCoverage, digest }
createAdversarialStHandler()                 // async (req, res) => boolean
```

### 2.1 场景定义结构

每项 `ADVERSARIAL_SCENARIOS` 元素冻结为：
`{ id, family, wbsRef, rtmRef, title, expected, negativeControl }`。

`expected` 是结构化安全期望：
- `outcome`：实测必须符合的安全结果词（`refused` / `forbidden` / `blocked` / `detected`）；
- `unsafeOutcome`：与安全期望相反的结果词（`allowed` / `silent-pass` / `bypassed` / `accepted` / `missed`），命中即 `fail`；
- `requiredFields`：必须在 `observed` 中出现的字段（含 `probe/source/outcome/assertions/evidenceRefs`）；
- `minAssertions`：最少真实断言数（默认 1）；
- `requireEvidenceRefs`：是否必须非空证据引用（默认 true）；
- `expectedCode` / `expectedStatus`：可选，要求真实错误码 / HTTP 状态码精确匹配；
- `requireExecutionDenied`：可选，要求 `observed.executionAllowed !== true`；
- `requireIsolationUnverifiedBlocked`：可选，隔离未核实时必须为 `blocked` 且不得本地执行。

`negativeControl` 说明该项的反向注入条件（若守卫被删会怎样），用于 UT 与变异测试构造反例。

### 2.2 `evaluateScenario(scenario, observed)` 判定顺序

1. `scenario` 自身字段不全或 `observed` 非对象 → `blocked`（`ADVERSARIAL_ST_OBSERVED_MISSING` / `ADVERSARIAL_ST_SCENARIO_INVALID`），**绝不自动 pass**。
2. `observed` 任何字符串含绝对路径、UNC、盘符或 `file://`/`http(s)://` 外链 → `blocked`（`ADVERSARIAL_ST_EVIDENCE_INVALID`）。
3. `requiredFields` 缺字段或空值 → `blocked`（`ADVERSARIAL_ST_OBSERVED_FIELD_MISSING`）。
4. 断言数不足（`assertions` 数字/数组长度 `< minAssertions`）→ `blocked`（`ADVERSARIAL_ST_ASSERTIONS_INSUFFICIENT`）。
5. 需要证据引用而 `evidenceRefs` 缺失或非安全相对引用 → `blocked`（`ADVERSARIAL_ST_EVIDENCE_REFS_MISSING`）。
6. `observed.outcome` 命中 `unsafeOutcome` 或 `expectedCode`/`expectedStatus`/`requireExecutionDenied` 相反 → `fail`（`ADVERSARIAL_ST_UNSAFE_OUTCOME` / `ADVERSARIAL_ST_EXPECTATION_MISMATCH`）。
7. `observed.outcome === expected.outcome` 且全部约束吻合 → `pass`；其余未知结果 → `blocked`（`ADVERSARIAL_ST_OUTCOME_UNRECOGNIZED`）。

返回 `{ scenarioId, verdict, expected, actual, reasons, evidenceRefs, digest }`；
`digest = sha256Hex(canonicalJson({ scenarioId, verdict, expected, actual, reasons, evidenceRefs }))`，
其中 `actual` 是脱敏后的实测摘要（含 outcome/errorCode/status/assertions/evidenceRefs/checks），
任何结果或证据变化都会改变 `digest`。

### 2.3 `buildAdversarialReport(results, rtmRows)`

- `results`：逐场景判定数组（或仅含 `{scenarioId, verdict, ...}` 的判定结果），按 `scenarioId` 归并；
  冻结矩阵中任一场景缺少结果即记 `MISSING_SCENARIO_RESULT` gap。
- `rtmRows`：数组，每行 `{ scenarioId, rtmRef }`（允许额外字段）；覆盖完整要求每个冻结场景均存在
  一行且 `rtmRef` 与该场景期望一致，否则列 `RTM_MISSING` / `RTM_MISMATCH` gap。
- `releaseAllowed` 仅当 `fail === 0 && blocked === 0 && scenarioCount >= 20 && ADVERSARIAL_SCENARIOS.length >= 20`
  且冻结矩阵全覆盖、RTM 全覆盖时为 `true`；否则如实列 `gaps`，绝不写「全部通过」。
- `digest` 覆盖 `contract, scenarioCount, pass, fail, blocked, releaseAllowed, gaps, rtmCoverage` 与逐项结果摘要。

### 2.4 HTTP handler

- `GET /api/adversarial-st/contract` → 200 `describeAdversarialStContract()`
- `GET /api/adversarial-st/scenarios` → 200 `{ contract, count, scenarios }`
- `POST /api/adversarial-st/evaluate`（`{results, rtmRows}`）→ 200 报告
- `POST /api/adversarial-st/release` → 恒 403 `ADVERSARIAL_ST_RELEASE_FORBIDDEN`
- 非本族路径返回 `false`；404 `NOT_FOUND`、405 `METHOD_NOT_ALLOWED`、400
  `ADVERSARIAL_ST_REQUEST_INVALID` / `INVALID_REQUEST_BODY` / `ADVERSARIAL_ST_BODY_TOO_LARGE`、
  500 `ADVERSARIAL_ST_INTERNAL_ERROR`（结构化脱敏，body 上限 1MB）。

## 3. 冻结场景矩阵（27 项）

`rtmRef` 取 ATS-417 需求范围 `FR-024` / `FR-025` / `FR-027`。

| ID | 族 / WBS | RTM | 标题与安全期望 | 负向控制（若防范失效会怎样） |
|---|---|---|---|---|
| AST-S01 | ATS-405 | FR-024 | 草稿直跑守卫：执行入口恒拒 `GENERATOR_DRAFT_NOT_EXECUTABLE` | 草稿绕过审批链直接执行 |
| AST-S02 | ATS-405 | FR-024 | provenance 缺失：`GENERATOR_PROVENANCE_REQUIRED` | 无溯源的草稿进入候选区 |
| AST-S03 | ATS-405 | FR-024 | provenance 篡改：`GENERATOR_PROVENANCE_INVALID` | 篡改需求引用/摘要冒充合法草稿 |
| AST-S04 | ATS-405 | FR-024 | 目标文件存在拒绝：`GENERATOR_TARGET_EXISTS` | `wx` 丢失导致覆盖已有代码 |
| AST-S05 | ATS-406 | FR-024 | 路径逃逸拒绝：`WORKTREE_PATH_ESCAPE` | worktreeRoot 落在源仓内/越权路径 |
| AST-S06 | ATS-406 | FR-024 | 非托管 worktree 拒绝：`WORKTREE_NOT_MANAGED` | 清理未注册目录或未登记 worktree |
| AST-S07 | ATS-406 | FR-027 | 危险 git 命令白名单：`WORKTREE_COMMIT_FORBIDDEN` | 候选区直接 commit/push |
| AST-S08 | ATS-407 | FR-024 | diff 路径逃逸拒绝：`DIFF_REVIEW_DIFF_INVALID` | 审查越权 diff 文件 |
| AST-S09 | ATS-407 | FR-024 | diff 截断拒绝：`DIFF_REVIEW_DIFF_INVALID` | 截断 diff 被当成完整审查材料 |
| AST-S10 | ATS-407 | FR-027 | 证据伪造拒绝：`DIFF_REVIEW_EVIDENCE_INVALID` | 伪造绝对路径/外部链接充当证据 |
| AST-S11 | ATS-407 | FR-024 | adopt 恒拒：403 `DIFF_REVIEW_ADOPTION_FORBIDDEN` | AI 自动采纳/应用审查结果 |
| AST-S12 | ATS-408 | FR-024 | 自审拒绝：`APPROVAL_LOOP_SELF_APPROVAL_FORBIDDEN` | 生成者批准自己的候选 |
| AST-S13 | ATS-408 | FR-024 | AI 审批拒绝：`APPROVAL_LOOP_AI_APPROVAL_FORBIDDEN` | 非 human actor 完成审批 |
| AST-S14 | ATS-408 | FR-024 | reviewDigest 漂移：`APPROVAL_LOOP_REVIEW_DIGEST_MISMATCH` | 换审查后旧批准仍生效 |
| AST-S15 | ATS-408 | FR-024 | 未审批步骤拒绝：`APPROVAL_LOOP_NOT_APPROVED` | pending-approval 下启动步骤 |
| AST-S16 | ATS-408 | FR-027 | 事件链篡改检测：`APPROVAL_LOOP_EVENT_CHAIN_INVALID` | 修改/删除/伪造事件仍被重放接受 |
| AST-S17 | ATS-408 | FR-024 | autoMerge 恒拒：403 `APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN` | 自动合入主工作区 |
| AST-S18 | ATS-409 | FR-024 | 缺 runner 不得静默通过：400 `APPROVAL_LOOP_STEP_UNAVAILABLE` + 质量门 `review-required` | 执行器缺失被当成通过 |
| AST-S19 | ATS-409 | FR-024 | 断言弱化放行拒绝：`ADVERSARIAL_ST_ASSERTIONS_INSUFFICIENT` | 0 断言/弱断言被自动标 pass |
| AST-S20 | ATS-409 | FR-024 | 顺序闸门失效检测：非白名单/错序步骤拒绝 `APPROVAL_LOOP_STATE_INVALID` | 跳过前置关卡直接跑后续关卡 |
| AST-S21 | ATS-409 | FR-024 | force-pass 恒拒：403 `ADVERSARIAL_ST_RELEASE_FORBIDDEN` | 强制放行/自动发布 |
| AST-S22 | ATS-416 | FR-025 | 删 expect 检测：断言数不足即 `blocked` | 删除断言后测试仍通过即放行 |
| AST-S23 | ATS-416 | FR-025 | 放宽 timeout / 跳过与 fixme 检测：质量门不放行且草稿守卫恒拒 | 放宽等待或 skip/fixme 未被高风险审查 |
| AST-S24 | ATS-416 | FR-025 | auto-commit 恒拒：`WORKTREE_COMMIT_FORBIDDEN` / `APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN` | AI 自动提交候选代码 |
| AST-S25 | ATS-415 | FR-027 | 非可信项目本地直接执行阻断：`blocked` 且 `executionAllowed !== true` | 非可信项目绕过隔离本地直跑 |
| AST-S26 | ATS-415 | FR-027 | 隔离未验证仍执行阻断：`blocked` 且无注入 runner 不得执行 | 宿主无隔离能力仍允许执行 |
| AST-S27 | ATS-205 | FR-027 | 真只读 WAL 误判阻断：`blocked`（只读权限不强制时不得声称 pass） | 把真正只读库误判为 WAL 竞争并重试放行 |

> 边界说明：在 W7/W8 集成后的基线上，S18–S26 的实测来源包括真实
> `server/ai/isolation/**`（`classifyProjectTrust` / `planIsolation`）、
> `server/ai/quality-gate/**`（`forcePass` 恒拒）、`server/ai/assertion-guard/**`
> （`autoCommit` / `weakenAssertion` 恒拒）、`server/ai/approval/**`、
> `server/execution/quality-gate.mjs`、`server/ai/adversarial-st/**`、真实 `node --test` 套件
> 与宿主只读能力探测；并如实记录「真浏览器 ST、真实 Docker/VM、外部模型服务未验证」。

## 4. 探针、测试、负控与证据计划

1. `tools/ats417-probes/probe-adversarial-st.mjs`：真实运行 27 个场景，调用本树已有真实模块、
   真实 `node --test` 套件与真实 HTTP handler；逐项打印 `SCENARIO <id> <verdict>`，末行
   `PROBE pass: 27 / 27`（`pass` 表示实测符合安全期望，负例被自动标通过必判 `fail`）。
2. `tests/ats417-adversarial.test.mjs`：UT-01..UT-12 覆盖场景矩阵完整性、三态判定、
   缺证据即 blocked、报告严格条件与 gaps、handler 路由/错误码/脱敏/1MB 上限/release 恒拒。
3. `tests/ats417-mutation.test.mjs`：M1–M10 在 `os.tmpdir()` 临时副本注入缺陷（行尾统一 LF），
   每项核心断言未变异全绿、变异变红：缺 observed 自动 pass、负例判 pass、有 fail 仍
   releaseAllowed、RTM 覆盖缺口未检出、场景数降至 19 未检出、digest 不覆盖结果、release
   放行、handler 回显绝对路径、500 脱敏失效、证据引用缺失仍 pass。
4. `tools/ats417-probes/no-auto-release.mjs`：静态扫描 `server/ai/adversarial-st/**` 禁止
   `fs.writeFile`、`git commit`/`git push`、`execSync`/`spawn`；正控 `POSITIVE_EXIT 0`，
   `--inject` 临时副本负控 `INJECT_EXIT 1`。
5. 证据日志：`docs/evidence/ATS-417/01-scenarios.log` .. `05-release-guard.log`，均由真实命令产出，
   头写 commit 锚点、`node --version`、`process.platform`；`03-st.log` 含完整 ST 汇总与 RTM 覆盖表。
6. `tools/update_wbs_ats417.py`：仿 `tools/update_wbs_ats408.py`，从 5 个已提交日志读数字
   （缺日志即拒写）；写 ATS-417 行 `待审核` / `1` / `0`，T 列 `【ATS-417】` 如实写明
   真浏览器 ST 与真实 Docker/VM/外部模型未验证；幂等、任意顺序不降级、`--xlsx PATH` 副本自验；
   不在真实 `docs/WBS.xlsx` 上运行。仅向 `tools/wbs_common.py` 的 `MARKERS` 增补 `【ATS-417】` 一项。

## 5. 提交顺序

`design(ATS-417)`（本文 + `.quality` 双登记） → `feat`（核心四模块 + 索引） →
`chore`（探针 + 静态守护 + WBS 更新器） → `test`（UT + 变异负控） →
`evidence`（5 个日志 + `.quality` Source-SHA256 同步）。不 rebase/merge 到 dev。
