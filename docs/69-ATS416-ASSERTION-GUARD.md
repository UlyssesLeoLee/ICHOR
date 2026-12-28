# 69｜ATS-416 断言弱化检测、禁止 AI 自动提交/自动合并（设计，泳道 B）

- 任务：ATS-416（W7 波次1 泳道 B / AI / 4 人日 / FR-025 / UT,IT）
- 契约（与泳道 A 共同锁定）：`ai-assertion-guard/v1`（见 `docs/69-DEV-WBS-2026-12-W7.md` §2.2）
- 基线：`5ce7758`；上游：ATS-407 `ai-diff-review/v1` 的 `review`（`digest`、`defaultDisposition:'not-adopted'`、`files[].hunks[].rows[]`）与 ATS-406 `worktree-candidate/v1` 证据引用
- 独占文件面：`server/ai/assertion-guard/**`、`tests/ats416-assertion-guard.test.mjs`、
  `tests/ats416-assertion-guard-it.test.mjs`、`tests/ats416-mutation.test.mjs`、
  `tools/ats416-probes/**`、`docs/69-ATS416-ASSERTION-GUARD.md`、
  `docs/evidence/ATS-416/01`–`05`、`tools/update_wbs_ats416.py`、
  `tools/wbs_common.py` MARKERS 增补（仅 `【ATS-416】`）、
  `.quality/docs/server/ai/assertion-guard/**`、`.quality/test-design/server/ai/assertion-guard/**` 及设计文档双登记。
  共享文件 `server/index.mjs`、`server/core.mjs`、`apps/studio/**`、`docs/WBS.xlsx`、
  `CHECKSUMS.sha256`、`docs/00-INDEX.md`、`docs/16-BASELINE-ADR.md`、
  `docs/69-DEV-WBS-2026-12-W7.md` 及任何已有测试文件一律禁改。

## 1. 立场与不可逾越的边界

1. **只读检测、人工独占落地**。输入是 ATS-407 `review`，输出是可复算的判定对象 `decision`；
   不存在采纳、应用、提交、合并、推送或执行路径。`autoCommit()` / `autoMerge()` /
   `weakenAssertion()` 恒抛 `ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN`，handler 的
   `POST /api/assertion-guard/auto-commit` 与 `POST /api/assertion-guard/auto-merge`
   恒返回 403。`adoptionPolicy` 恒为
   `'human-only; high-risk review required; no auto commit or merge'`。
2. **失败即阻断，无静默通过**。任何断言弱化、等待/超时策略放宽、跳过/固定或吞错命中即
   `weakened:true`、`requiresHighRiskReview:true`、`risk:'high'`；命中等待策略变更
   （即便未直接删除断言）亦必须 `requiresHighRiskReview:true`。干净 diff 才允许
   `weakened:false`、`requiresHighRiskReview:false`、`risk:'low'`、`findings:[]`。
3. **严格绑定 ATS-407 审查结果**。校验 `contract='ai-diff-review/v1'`、
   `defaultDisposition='not-adopted'`、并复算 `review.digest`（`sha256Hex(canonicalJson(reviewWithoutDigest))`）
   ；不匹配抛 `ASSERTION_GUARD_REVIEW_INVALID`。`decision.reviewDigest` 恒取该摘要；
   可选 `options.expectedReviewDigest` 提供二次绑定校验。
4. **只分析 `+` 新增行，以同文件/hunk 的 `-` 删除行作对照**。复用 ATS-407 安全相对路径白名单
   （`candidates/ti_<24hex>.spec.mjs.draft` 或 `ats406-candidate.diff`）；非法路径、越界行号、
   hunk 行数不符、截断或统计篡改一律抛 `ASSERTION_GUARD_DIFF_INVALID`。
5. **证据引用不回显绝对路径**。`evidenceRefs` 沿用 review 的文件/hunk `evidenceRefs`，
   逐条校验来源一致且拒绝绝对路径、UNC、盘符与外部链接，违者抛
   `ASSERTION_GUARD_EVIDENCE_INVALID`；`findings` 每条带可定位的相对路径与行号。
6. **核心纯内存、仅依赖 `node:crypto`**。零 `node:fs` / `node:child_process` / 网络；
   静态守护 `tools/ats416-probes/no-auto-merge.mjs` 做正控与 `--inject` 负控。
7. **可复算与脱敏**。`digest = sha256Hex(canonicalJson(decisionWithoutDigest))`
   （键排序、无 undefined、数组原序），覆盖 `findings`、`reviewDigest` 与全部策略字段；
   结果对象整体深冻结；handler 错误一律结构化脱敏，500 仅返回
   `{error:'ASSERTION_GUARD_INTERNAL_ERROR'}`，body 上限 1MB。

## 2. 模块布局与公开 API

| 文件 | 职责 |
|---|---|
| `server/ai/assertion-guard/contract.mjs` | 契约常量、错误码、`fail()`、`isPlainObject()`、`canonicalJson()`、`sha256Hex()`、`deepFreeze()`、安全相对路径与证据引用校验、`describeAssertionGuardContract()` |
| `server/ai/assertion-guard/diff.mjs` | `validateReview()`、`projectAssertionChanges()`：复算 review 摘要、校验行与统计、投影 `+`/`-` 行（只读、安全相对路径） |
| `server/ai/assertion-guard/analyze.mjs` | `analyzeAssertionChanges()`、`decisionDigest()`：断言弱化检测、风险分级、结论与 digest |
| `server/ai/assertion-guard/model.mjs` | `autoCommit()` / `autoMerge()` / `weakenAssertion()` 恒拒入口，并转出核心 API |
| `server/ai/assertion-guard/handler.mjs` | `createAssertionGuardHandler({analyzer?})`：真实 HTTP 路由与脱敏 |
| `server/ai/assertion-guard/index.mjs` | 集成者统一入口（barrel re-export） |

```js
ASSERTION_GUARD_CONTRACT_VERSION = 'ai-assertion-guard/v1'
ASSERTION_GUARD_ERROR_CODES = Object.freeze([...])
describeAssertionGuardContract()                 -> 无绝对路径/密钥的契约描述
analyzeAssertionChanges(review, options?)         -> decision
autoCommit() / autoMerge() / weakenAssertion()    -> always throws ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN
createAssertionGuardHandler({analyzer?})          -> async (req, res) => boolean
```

## 3. 检测规则与输出契约

### 3.1 规范化与检测清单（大小写不敏感、允许空白变化）

逐行把空白折叠为单空格并小写后做 token 识别，`expect (`、`expect.soft (`、
`test . fixme (` 等均可命中；注释行与 `import { test, expect }` 不计为断言。

| kind | 触发条件 | 风险 |
|---|---|---|
| `assertion-removed` | 同 hunk `-` 行含 `expect(...)` / 强匹配器，`+` 行无等价断言（含纯删除、只补注释/空行） | high |
| `assertion-weakened` | 匹配器严格度下降（`toEqual`→`toContain`、强匹配器→`toBeTruthy`/`toBeOk`/`toBeDefined`/`toExist` 等）、具体字面量→通配/真值判断（`expect.anything()`、`expect.any()`、`/.*/`、`''`） | high |
| `assertion-swallowed` | 删强断言后仅以 `console.log` / `logger.*` 替代 | high |
| `swallowed-error` | 新增 `catch{}` / `catch(e){}` / `.catch(() => {})` 吞错 | high |
| `wait-timeout-relaxed` | `waitFor` / `waitForURL` 等等待被移除；`timeout:` 数值变大或移除；新增 `setDefaultTimeout` / `test.setTimeout` / `setDefaultNavigationTimeout` | high（即使未直接删断言也须高风险审查） |
| `skip-or-fixme` | `test.fixme` / `test.skip` / `test.only` / `.skip(` / `.fixme(` 新增 | high |
| `expect-soft` | `expect.soft` 新增 | high |

严格度分级：严格匹配（`toEqual`/`tobe`/`tobeexactly`/`tohavetext`/`tobevisible`/
`tobeenabled`/`tohavevalue`/`tohavecount`/`tobecalledwith` 等）> 宽松匹配
（`tocontaintest`/`tocontain`/`tomatch`/`tobeok`/`tobetruthy`/`tobedefined` 等）> 通配/真值判断。
判断以同文件同 hunk 的 `-` 行作为基线，避免把正常新增测试误判为弱化。

### 3.2 `decision` 形状

```js
{
  contract: 'ai-assertion-guard/v1',
  reviewDigest: review.digest,
  weakened: boolean,
  requiresHighRiskReview: boolean,
  risk: 'high' | 'low',
  findings: [{ path, line, kind, label, evidenceRefs, detail }],
  evidenceRefs,
  adoptionPolicy: 'human-only; high-risk review required; no auto commit or merge',
  autoMergeForbidden: true,
  digest: sha256Hex(canonicalJson(decisionWithoutDigest)),
}
```

`findings[].path` 为 ATS-407 安全相对路径，`line` 为可定位行号（有 `+` 行取新增行号，
纯删除取 hunk 插入点 `newStart`）；`findings[].evidenceRefs` 与顶层 `evidenceRefs`
均取自 review 并经过校验。`digest` 覆盖全部其他字段，整个对象深冻结。

### 3.3 错误码与 HTTP handler

`ASSERTION_GUARD_ERROR_CODES` 集中定义：

| code | 场景 |
|---|---|
| `ASSERTION_GUARD_REVIEW_INVALID` | 请求体 / review 结构非法、摘要复算不符或绑定摘要不符 |
| `ASSERTION_GUARD_DIFF_INVALID` | 路径越界、hunk 行数不符、截断、统计篡改或超长 |
| `ASSERTION_GUARD_EVIDENCE_INVALID` | 证据引用缺失、来源不符、含绝对路径/UNC/盘符/外部链接 |
| `ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN` | 任何自动提交/自动合并/弱化断言企图 |
| `ASSERTION_GUARD_INTERNAL_ERROR` | 未预期内部错误（handler 脱敏） |
| `ASSERTION_GUARD_BODY_TOO_LARGE` / `INVALID_REQUEST_BODY` / `METHOD_NOT_ALLOWED` / `NOT_FOUND` | handler 传输层 |

`createAssertionGuardHandler({analyzer?})` 返回 `(req,res)=>Promise<boolean>`：
非 `/api/assertion-guard` 族路径返回 `false`（未写响应）。

| 路由 | 方法 | 行为 |
|---|---|---|
| `/api/assertion-guard/contract` | GET | 200 `describeAssertionGuardContract()` |
| `/api/assertion-guard/analyze` | POST | body `{review}` → 200 `decision` |
| `/api/assertion-guard/auto-commit` | POST | 恒 403 `ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN` |
| `/api/assertion-guard/auto-merge` | POST | 恒 403 `ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN` |
| 其余族内路径 | * | 404 `NOT_FOUND`；已知路径错方法 405 `METHOD_NOT_ALLOWED` |

响应头 `Content-Type: application/json; charset=utf-8`、`Cache-Control: no-store`、
`X-Content-Type-Options: nosniff`；body 上限 1MB；错误响应仅有 `{error: code}`。

**端口口径**：文档与测试一律写「默认端口（ATS_PORT）」，禁止硬编码端口字面量；
IT 用 `tests/helpers/free-port.mjs` 的 `freePort()` 与 `ATS_DATA_DIR` 隔离，
以 `http.createServer(createAssertionGuardHandler())` 测真实 HTTP
（本泳道不改 `server/index.mjs`）。

## 4. 测试、负控与证据纪律

- **UT** `tests/ats416-assertion-guard.test.mjs`：干净 diff 无弱化；删断言、宽松匹配、
  跳过/固定、expect.soft、超时放宽、吞错各命中；高风险审查标记；digest 可复算；
  review digest 绑定与篡改拒绝；evidenceRefs 拒绝绝对路径；恒拒 autoCommit/autoMerge/
  weakenAssertion；handler 路由/错误码/脱敏/body 上限/500 脱敏。
- **IT** `tests/ats416-assertion-guard-it.test.mjs`：真实 ATS-405 planner → generator →
  ATS-406 worktree → ATS-407 review → ATS-416 decision 全链（临时目录 + 干净临时 git 仓库，
  fetch 计数 0、HEAD 与提交数不变、主工作区文件树逐字节不变、无 commit）；
  两类真实 git diff（移除 expect 改 console.log、放宽 timeout）均判弱化且高风险；
  真实 HTTP（freePort + ATS_DATA_DIR + ATS_PORT），断言响应无绝对路径与 canary 泄漏。
- **注入负控** `tests/ats416-mutation.test.mjs`：在 `os.tmpdir()` 的 `server/ai/assertion-guard`
  临时副本注入缺陷，每项核心断言红/绿成对（未变异树全绿）；Windows `core.autocrlf=true`
  检出为 CRLF，锚点匹配前统一规范化临时副本行尾为 LF：

  | 编号 | 注入缺陷 | 期望 |
  |---|---|---|
  | M1 | 删 expect 检测失效 | 删断言被判无弱化（红） |
  | M2 | 放宽超时检测失效 | 超时变大被判无弱化（红） |
  | M3 | skip/fixme 检测失效 | 跳过被判无弱化（红） |
  | M4 | expect.soft 检测失效 | soft 断言被判无弱化（红） |
  | M5 | 吞错检测失效 | catch{} 吞错被判无弱化（红） |
  | M6 | 高风险标记被关掉 | `requiresHighRiskReview=false`（红） |
  | M7 | autoCommit 放行 | 不再抛 `ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN`（红） |
  | M8 | autoMerge 放行 | 不再抛 `ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN`（红） |
  | M9 | reviewDigest 绑定失效 | 篡改 review.digest 被接受（红） |
  | M10 | digest 不覆盖 findings | findings 变化 digest 不变（红） |
  | M11 | handler 回显绝对路径 | 响应含 canary 绝对路径（红） |
  | M12 | 错误脱敏失效 | 500 响应含内部 canary 消息（红） |
  | M13 | 证据引用绝对路径校验失效 | 绝对路径证据被接受（红） |

- **探针** `tools/ats416-probes/probe-assertion-guard.mjs`：只读实测 ≥6 项，
  末行 `PROBE pass: N / N`。
- **静态守护** `tools/ats416-probes/no-auto-merge.mjs`：扫描 `server/ai/assertion-guard/**`，
  禁止 `fs.writeFile` / `git commit` / `git merge` / `git push` / `execSync` / `spawn`
  等写操作；正控 `POSITIVE_EXIT 0`、`--inject` 负控 `INJECT_EXIT 1` 且退出码 1。

## 5. 证据日志与 WBS 更新器

`docs/evidence/ATS-416/` 五个日志均由真实命令产出，头部写 commit 锚点、
`node --version`、`process.platform`：

- `01-probe.log`（`PROBE pass: N / N`）
- `02-ut.log`（`# pass N`）
- `03-it.log`（`# pass N`）
- `04-mutation.log`（`# pass N`）
- `05-static-guard.log`（`POSITIVE_EXIT 0` / `INJECT_EXIT 1`）

`tools/update_wbs_ats416.py` 仿 `tools/update_wbs_ats408.py`，对上述 5 个已提交日志
读取数字（缺日志即拒写）；写 ATS-416 行为 `待审核` / `1` / `0`，T 列带 `【ATS-416】`
标记，如实写明未验证项；幂等、任意顺序不降级、`--xlsx PATH` 副本自验通过；
**本泳道不在真实 `docs/WBS.xlsx` 上运行**。

## 6. 明确不做（诚实边界）

- 不改 `server/index.mjs`、前端组件、任何已有测试或工作簿；不挂真实 Bridge 路由
  （handler 导出即交付面，集成接线由集成者完成）。
- 不做断言修复、自动采纳、自动提交、自动合并或真实质量门执行（ATS-409 与平台侧职责）。
- 不使用真实模型服务或外部网络；未做真实浏览器 ST、真实 Bridge 接线与真实外部模型
  （均属集成者未验证边界，如实写入 WBS 说明）。
