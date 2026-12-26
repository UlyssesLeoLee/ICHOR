# 67｜ATS-407 AI 生成 Diff 审查模型、证据引用与影响测试（设计）

- 任务：ATS-407（W5 波次1 泳道 A / FE/ST / FR-024 / 6 人日）
- 验收（WBS 原文）：**可查看逐文件差异、引用和影响测试；默认不采纳**。
- 契约（与泳道 B 共同锁定）：`ai-diff-review/v1`（见 `docs/67-DEV-WBS-2026-12-W5.md` §2）。
- 上游输入：ATS-406 `createWorktreeService().create()` 的 `result`（`worktree-candidate/v1`）
  与调用方注入的已知测试清单 `tests`；本层不创建 worktree、不重跑 generator、
  **不写文件、不 spawn 进程、不发起网络**。
- 独占文件面：`server/ai/diff-review/**`、`tests/ats407-review.test.mjs`、
  `tests/ats407-review-it.test.mjs`、`tests/ats407-mutation.test.mjs`、
  `tools/ats407-probes/**`、`docs/67-ATS407-DIFF-REVIEW.md`、
  `docs/evidence/ATS-407/01`–`05`、`tools/update_wbs_ats407.py`、
  `tools/wbs_common.py` 的 `MARKERS` 增补（仅 `【ATS-407】`）、
  `.quality/docs/server/ai/diff-review/**`、`.quality/test-design/server/ai/diff-review/**`。
  共享文件 `server/index.mjs`、`server/core.mjs`、`apps/studio/**`、`docs/WBS.xlsx`、
  `CHECKSUMS.sha256`、`docs/00-INDEX.md`、`docs/16-BASELINE-ADR.md`、
  `docs/67-DEV-WBS-2026-12-W5.md` 及任何已有测试文件一律禁改。

## 1. 立场与边界

1. **只读审查模型。** 输入是 ATS-406 已产出的 `result`，审查只做纯内存计算；
   任何采纳、应用、合并、提交、执行路径均不存在。`adoptReview()` 恒抛
   `DIFF_REVIEW_ADOPTION_FORBIDDEN`；handler 的 `POST /api/diff-review/adopt`
   恒返回 403。审批状态机与落地属 ATS-408；ATS-210/ATS-406 硬约束延续。
2. **证据只表达可复算事实。** 每条 `evidenceRefs` 逐条来自 `worktreeResult`，
   带 `source:'ats406-result'`；绝不回显 `worktreePath` 等本机绝对路径，
   不伪造证据文件链接、不拼接外部 URL。`worktreeResult.createdAt` 不进入审查对象或摘要。
3. **不编造影响测试。** 只用调用方注入的 `tests` 清单做精确 token 匹配；
   无注入或无命中即空数组并置 `summary.impactedTestsUnknown = true`。
4. **结构化拒绝与脱敏。** 所有非法输入抛带稳定 `code` 的 Error；handler 只输出
   结构化错误码，意外内部错误脱敏为 `DIFF_REVIEW_INTERNAL_ERROR`，不回显内部消息、
   栈片段或绝对路径；body 上限 1MB。

## 2. 模块布局与公开 API

| 文件 | 职责 |
|---|---|
| `server/ai/diff-review/contract.mjs` | 契约常量、错误码、`fail()`、`isPlainObject()`、`canonicalJson()`、`sha256Hex()`、`describeDiffReviewContract()` |
| `server/ai/diff-review/diff.mjs` | `parseUnifiedDiff(diffText)`：安全路径白名单、逐行解析、行数统计复算、截断检测 |
| `server/ai/diff-review/evidence.mjs` | `collectEvidenceRefs(worktreeResult)`：ATS-406 result 校验与证据引用抽取 |
| `server/ai/diff-review/impact.mjs` | `identifyImpactedTests({ provenance, files, tests? })`：精确 token 匹配、去重排序 |
| `server/ai/diff-review/model.mjs` | `buildDiffReview()`、`adoptReview()`、`reviewDigest()`，并转出核心 API |
| `server/ai/diff-review/handler.mjs` | `createDiffReviewHandler({ builder? })`：真实 HTTP 路由与脱敏 |
| `server/ai/diff-review/index.mjs` | 集成者统一入口（barrel re-export） |

所有模块仅依赖 Node 内建 `node:crypto`，不导入 `node:fs` / `node:child_process`，
静态守护 `tools/ats407-probes/no-auto-adopt.mjs` 对此做正控与 `--inject` 负控。

```js
buildDiffReview({ worktreeResult, tests? }) -> review
parseUnifiedDiff(diffText)                  -> { files, stats }
collectEvidenceRefs(worktreeResult)         -> evidenceRefs[]
identifyImpactedTests({ provenance, files, tests? }) -> impactedTests[]
adoptReview()                               -> always throws DIFF_REVIEW_ADOPTION_FORBIDDEN
createDiffReviewHandler({ builder? })       -> async (req, res) => boolean
describeDiffReviewContract()                -> 无绝对路径/密钥的契约描述
```

## 3. `ai-diff-review/v1` 契约细节

- `review.contract = 'ai-diff-review/v1'`；
  `defaultDisposition = 'not-adopted'`；
  `adoptionPolicy = 'human-only; no apply, merge, commit or execution'`。
- `review.files[]`：`{ path, status, stats, hunks:[{ header, oldStart, oldCount,
  newStart, newCount, rows:[{kind:'context'|'add'|'del', oldLine, newLine, text}],
  evidenceRefs, impactedTests }], evidenceRefs, impactedTests }`。
  `status` 为 `'added'`（`--- /dev/null`）或 `'modified'`。
  **每个 file 与每个 hunk 都带非空 `evidenceRefs`**（引用同一组来自 ATS-406 的证据）。
- `review.stats` 与 `file.stats` 均由实际解析出的行复算：
  `{ files, added, removed, context, hunks }`（`file.stats` 不含 `files`）。
  与 `worktreeResult.diff.stats` 不一致时抛 `DIFF_REVIEW_DIFF_INVALID`。
- `review.evidenceRefs[]`：每条 `{ kind, label, value, source:'ats406-result' }`，
  至少覆盖 `baseCommit`、`draft.sha256`、`candidate.sha256`、`diff.sha256`、
  `draft.provenance.{intentId,intentDigest,inputSha256,templateVersion,promptVersion,
  promptSha256,provider.id}`（另含候选/差异相对路径与 `draft.fileName`）。
  校验 `worktreeResult` 的形状、40-hex / 64-hex 摘要、白名单相对路径、
  `diff.sha256 === sha256(diff.text)`，并拒绝任何含绝对路径的引用值；
  缺失或非法抛 `DIFF_REVIEW_EVIDENCE_INVALID`。
- `review.impactedTests[]`：`{ uid, title, reason:'provenance'|'diff-content',
  matchedIn, line? }`，按 uid 去重排序；`line` 只在 `diff-content` 命中时出现。
  仅在 `draft.provenance` 或 diff 新增行（`kind==='add'`）中以**整 token 精确匹配**
  命中 `tests` 清单的 `{uid,title,file?,tags?}` 时产出；`provenance` 优先于 `diff-content`。
  file/hunk 的 `impactedTests` 是全局列表的相关子集（provenance 命中项对全文件/全 hunk 可见，
  diff-content 命中项按 `matchedIn` 与 hunk 新增行号区间过滤）。
  无命中返回空数组并置 `summary.impactedTestsUnknown = true`。
- `review.digest = sha256Hex(canonicalJson(reviewWithoutDigest))`：
  键排序、无 `undefined`、数组原序；`canonicalJson` 与 `reviewDigest()` 导出以便逐条复算。
  审查对象整体深冻结（不含任何时间字段，完全确定性）。

### 3.1 Unified diff 解析规则

- 支持 ATS-406 `unifiedDiff()` 产出及标准多文件、多 hunk、context/del/add 行：
  `diff --git <a|/dev/null> <b/path>`、可选 `new file mode <6位八进制>`、
  `--- <path>`、`+++ <path>`、`@@ -oldStart[,oldCount] +newStart[,newCount] @@`、
  逐行 `' '` / `'-'` / `'+'`、可选 `\\ No newline at end of file`。
- 路径先做白名单校验：只允许 `candidates/ti_[0-9a-f]{24}.spec.mjs.draft`
  或 `ats406-candidate.diff`；禁止 `..`、绝对路径、盘符、反斜杠、控制字符、
  超长路径（>200 字符）。`---` 与 `+++` 的路径须一致，且与 `diff --git` 来源匹配。
- 每个 hunk 实际 context+del 行数必须等于 `oldCount`，context+add 行数必须等于 `newCount`；
  文件至少有一个 hunk；EOF 前提前结束或出现无法识别的行即判截断/非法，
  一律抛 `DIFF_REVIEW_DIFF_INVALID`。上限：20,000 行 / 1,000,000 字符。

### 3.2 错误码

`DIFF_REVIEW_ERROR_CODES` 集中定义（核心五项 + handler 传输项）：

| code | 场景 |
|---|---|
| `DIFF_REVIEW_REQUEST_INVALID` | 请求体/参数/注入 `tests` 清单非法 |
| `DIFF_REVIEW_DIFF_INVALID` | diff 路径越界、语法非法、截断、行数统计不符、超长 |
| `DIFF_REVIEW_EVIDENCE_INVALID` | ATS-406 result 缺失字段、摘要/版本非法或含绝对路径 |
| `DIFF_REVIEW_ADOPTION_FORBIDDEN` | 任何采纳/应用/合并/提交/执行企图 |
| `DIFF_REVIEW_INTERNAL_ERROR` | 未预期内部错误（handler 脱敏） |
| `DIFF_REVIEW_BODY_TOO_LARGE` / `INVALID_REQUEST_BODY` / `METHOD_NOT_ALLOWED` / `NOT_FOUND` | handler 传输层 |

### 3.3 HTTP handler（集成者在 `/api/` 会话闸门后挂载）

`createDiffReviewHandler({ builder? })` 返回 `(req, res) => Promise<boolean>`：
非 `/api/diff-review` 族路径返回 `false`（未写响应）；处理了返回 `true`。

| 路由 | 方法 | 行为 |
|---|---|---|
| `/api/diff-review/contract` | GET | 200 `describeDiffReviewContract()` |
| `/api/diff-review/review` | POST | body `{worktreeResult, tests?}` → 200 `review` |
| `/api/diff-review/adopt` | POST | 恒 403 `{error:'DIFF_REVIEW_ADOPTION_FORBIDDEN'}` |
| 其余族内路径 | * | 404 `NOT_FOUND`；已知路径错方法 405 `METHOD_NOT_ALLOWED` |

响应头 `Content-Type: application/json; charset=utf-8`、`Cache-Control: no-store`、
`X-Content-Type-Options: nosniff`；body 上限 1MB；错误响应仅有 `{error: code}`。

**端口口径**：文档与测试一律写「默认端口（ATS_PORT）」，禁止硬编码端口字面量；
IT 用 `tests/helpers/free-port.mjs` 的 `freePort()` 与 `ATS_DATA_DIR` 隔离，
以 `http.createServer(createDiffReviewHandler(...))` 测真实 HTTP
（本泳道不改 `server/index.mjs`）。

## 4. 测试、负控与证据纪律

- **UT** `tests/ats407-review.test.mjs`：确定性解析、多文件/多 hunk、路径逃逸拒绝、
  截断/超长/统计不符、证据引用完整性、影响测试命中与未命中、digest 复算、
  默认不采纳与 adopt 恒拒、handler 错误码与脱敏、body 上限、500 脱敏。
- **IT** `tests/ats407-review-it.test.mjs`：真实 ATS-405 planner → generator →
  ATS-406 worktree → ATS-407 review 全链（临时目录 + 干净临时 git 仓库，
  fetch 计数 0、HEAD 与提交数不变、源树逐文件摘要不变）；真实 HTTP（freePort +
  ATS_DATA_DIR + ATS_PORT），断言响应无绝对路径、无 canary 泄漏。
- **注入负控** `tests/ats407-mutation.test.mjs`：在 `os.tmpdir()` 的 `server/ai/diff-review`
  临时副本内注入缺陷，每项核心断言红/绿成对（未变异树全绿）：

  | 编号 | 注入缺陷 | 期望 |
  |---|---|---|
  | M1 | 路径白名单失效 | 越界路径被接受（红） |
  | M2 | diff 截断未被拒 | 截断 diff 被接受（红） |
  | M3 | 行数统计篡改 | 篡改 stats 被接受（红） |
  | M4 | 证据引用丢失 | 缺必需 ref 仍通过（红） |
  | M5 | 影响测试编造 | 无命中时产出捏造测试（红） |
  | M6 | digest 不覆盖内容 | 内容变化 digest 不变（红） |
  | M7 | 默认采纳被打开 | `defaultDisposition` 非 `not-adopted`（红） |
  | M8 | adopt 未恒拒 | `adoptReview()` 不抛（红） |
  | M9 | handler 回显绝对路径 | 响应含 canary 绝对路径（红） |
  | M10 | 错误脱敏失效 | 500 响应含内部 canary 消息（红） |
  | M11 | tests 清单未注入仍命中 | 未注入 tests 仍产出命中（红） |
  | M12 | 证据 provenance 校验失效 | 缺失/非法 provenance 仍通过（红） |

- **探针** `tools/ats407-probes/probe-diff-review.mjs`：只读实测 ≥6 项，末行 `PROBE pass: N / N`。
- **静态守护** `tools/ats407-probes/no-auto-adopt.mjs`：扫描 `server/ai/diff-review/**`，
  禁止 `git commit`/`git push`/`execSync`/`spawn`/`fs.writeFile` 等写操作；
  正控 `POSITIVE_EXIT 0`、`--inject` 负控 `INJECT_EXIT 1` 且退出码 1。

## 5. 证据日志与 WBS 更新器

`docs/evidence/ATS-407/` 五个日志均由真实命令产出，头部写 commit 锚点、
`node --version`、`process.platform`：

- `01-probe.log`（`PROBE pass: N / N`）
- `02-ut.log`（`# pass N`）
- `03-it.log`（`# pass N`）
- `04-mutation.log`（`# pass N`）
- `05-static-guard.log`（`POSITIVE_EXIT 0` / `INJECT_EXIT 1`）

`tools/update_wbs_ats407.py` 仿 `tools/update_wbs_ats406.py`，对上述 5 个已提交日志
读取数字（缺日志即拒写）；写 ATS-407 行为 `待审核` / `1` / `0`，T 列带 `【ATS-407】`
标记，如实写明未验证项；幂等、任意顺序不降级、`--xlsx PATH` 副本自验通过；
**本泳道不在真实 `docs/WBS.xlsx` 上运行**。

## 6. 明确不做（诚实边界）

- 不做审批状态机、落地、应用、合并、提交、执行（ATS-408 与平台侧职责）。
- 不改 `server/index.mjs`、前端组件、任何已有测试或工作簿；不挂真实 Bridge 路由
  （handler 导出即交付面，集成接线由集成者完成）。
- 不使用真实模型服务或外部网络；未做真实浏览器 ST（属集成者未验证边界）。
- 双栏视图 `ai-diff-review-view/v1` 由泳道 B 实现，本设计只交付审查模型与接口。
