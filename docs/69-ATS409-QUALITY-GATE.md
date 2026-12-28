# 69｜ATS-409 生成脚本质量门（设计，泳道 A）

- 任务：ATS-409（W7 波次1 泳道 A / BE / FR-024 / IT）
- 契约：`ai-quality-gate/v1`（与 `docs/69-DEV-WBS-2026-12-W7.md` §2.1 锁定）
- 基线：`5ce7758`
- 上游：ATS-407 `ai-diff-review/v1` 的 `review`（`digest`）、ATS-408 `ai-approval-loop/v1` 的 `session`
  （`reviewDigest`、人工批准状态）、ATS-416 `ai-assertion-guard/v1` 的 `assertionDecision`
- 独占文件面：`server/ai/quality-gate/**`、`tests/ats409-quality-gate.test.mjs`、
  `tests/ats409-quality-gate-it.test.mjs`、`tests/ats409-mutation.test.mjs`、
  `tools/ats409-probes/**`、`docs/69-ATS409-QUALITY-GATE.md`、`docs/evidence/ATS-409/01`–`05`、
  `tools/update_wbs_ats409.py`、`tools/wbs_common.py` MARKERS 增补（仅 `【ATS-409】`）、
  `.quality/docs/server/ai/quality-gate/**`、`.quality/test-design/server/ai/quality-gate/**`
  及设计文档双登记。共享文件 `server/index.mjs`、`server/core.mjs`、`apps/studio/**`、
  `docs/WBS.xlsx`、`CHECKSUMS.sha256`、`docs/00-INDEX.md`、`docs/16-BASELINE-ADR.md`、
  `docs/69-DEV-WBS-2026-12-W7.md` 及任何已有测试文件一律禁改。

## 1. 立场与不可逾越的边界

1. **失败即阻断，无静默通过**。三项必需关卡 `CHECKS = ['lint','typecheck','controlled-retest']`
   顺序严格；任一项未 `passed` 不得启动后一项。只有注入 runner **实际返回** `{outcome:'passed',...}`
   才记为通过；缺 runner、runner 异常或返回 `failed`/`blocked` 一律拒绝下游，门为 `failed`/`blocked`。
2. **审批与审查双重绑定**。`createQualityGate` 校验 ATS-408 `session`（`contract='ai-approval-loop/v1'`、
   `state` 处于已批准且未 closed 集合、事件链/摘要可复算），复算 ATS-407
   `reviewDigest(review) = sha256Hex(canonicalJson(reviewWithoutDigest))` 并匹配 `session.reviewDigest`；
   审查对象变化即旧门失效（`QUALITY_GATE_REVIEW_DIGEST_MISMATCH`）。未经 ATS-408 人工批准不执行关卡。
3. **断言守卫前置**。缺失 `assertionDecision` 一律 `QUALITY_GATE_ASSERTION_DECISION_REQUIRED`，
   绝不视为无弱化；`weakened===true` 或 `requiresHighRiskReview===true` 一律
   `QUALITY_GATE_ASSERTION_WEAKENED`，门最终 `blocked`。只有明确 `weakened:false` 且
   `requiresHighRiskReview:false` 的判定才允许关卡启动。
4. **禁止 AI 落地**。核心模块纯内存、仅依赖 `node:crypto`，零 `node:fs` / `node:child_process` /
   网络；`forcePass()` / `merge()` / `commitCandidate()` 恒抛 `QUALITY_GATE_MERGE_FORBIDDEN`，
   handler 的 `/force-pass` 与 `/merge` 恒 403。最终 `status='passed'` 只表示「可以交接给人工合入」，
   附 `handoff.mergeAction='human-only; not performed'`，绝不声称已合入。
5. **可复算与脱敏**。`canonicalJson`（键排序、无 `undefined`、数组原序）+ SHA-256；结果对象深冻结；
   `evidenceRefs` 逐条 `{kind,label,value,source}`，拒绝绝对路径、UNC、盘符与外部链接
   （`QUALITY_GATE_EVIDENCE_INVALID`）；HTTP 错误仅 `{error: code}`，500 脱敏为
   `{error:'QUALITY_GATE_INTERNAL_ERROR'}`，不回显内部消息、栈片段或绝对路径；body 上限 1MB。

## 2. 模块布局与公开 API

| 文件 | 职责 |
|---|---|
| `server/ai/quality-gate/contract.mjs` | 常量、错误码、`fail`、`isPlainObject`、`canonicalJson`、`sha256Hex`、`deepFreeze`、`describeQualityGateContract` |
| `server/ai/quality-gate/model.mjs` | 门控聚合状态机、digest、链重放、恒拒落地入口，并转出核心 API |
| `server/ai/quality-gate/handler.mjs` | `createQualityGateHandler({runners?, store?})`：真实 HTTP 路由与脱敏 |
| `server/ai/quality-gate/index.mjs` | 集成者统一入口（barrel re-export） |

所有模块仅依赖 `node:crypto`，静态守护 `tools/ats409-probes/no-force-pass.mjs` 做正控与 `--inject` 负控。

```js
QUALITY_GATE_CONTRACT_VERSION = 'ai-quality-gate/v1'
QUALITY_GATE_CHECKS = Object.freeze(['lint','typecheck','controlled-retest'])
QUALITY_GATE_ERROR_CODES = Object.freeze([...])
describeQualityGateContract()                    -> 无绝对路径/密钥的契约描述
createQualityGate({ session, review, assertionDecision? }) -> gate
evaluateCheck(gate, { check, actor, outcome, summary, evidenceRefs? }) -> gate
runQualityGate(gate, { actor, runners, assertionDecision? }) -> gate
forcePass() / merge() / commitCandidate()        -> always throws QUALITY_GATE_MERGE_FORBIDDEN
replayChecks(checks, expectedDigest?)            -> { gate, digest }
createQualityGateHandler({ runners?, store? })   -> async (req, res) => boolean
```

## 3. 门控状态机与摘要契约

### 3.1 创世与确定性

- `genesisPayload = { contract:'ai-quality-gate/v1', sessionId, sessionReviewDigest, checks: CHECKS }`；
  `gateId = 'qg_' + sha256Hex(canonicalJson(genesisPayload)).slice(0,24)`，无时钟、无随机。
- `gate = { contract, gateId, status, sessionId, sessionReviewDigest, assertionGuard, checks, handoff?, digest }`；
  初始 `status='blocked'`、`checks=[]`，`gate.digest = sha256Hex(canonicalJson(gateWithoutDigest))`，
  覆盖 `sessionReviewDigest`、逐项关卡结果、`assertionGuard` 结论与交接信息；整体深冻结。
- `assertionGuard` 由 `assertionDecision` 规范化为
  `{ contract:'ai-assertion-guard/v1', status:'clear'|'weakened'|'decision-required', verdict,
    weakened, requiresHighRiskReview, digest }`；缺失判定 `status='decision-required'`、
  `verdict='QUALITY_GATE_ASSERTION_DECISION_REQUIRED'`；弱化判定 `status='weakened'`、
  `verdict='QUALITY_GATE_ASSERTION_WEAKENED'`。`runQualityGate` / `evaluateCheck` 遇到非 `clear`
  一律按 `verdict` 抛错，绝不执行任何关卡。

### 3.2 已批准会话集合与顺序闸门

- 依据 `server/ai/approval/contract.mjs` 的 `APPROVAL_LOOP_STATES`，已批准且未 closed 状态集合为
  `['approved','typecheck-running','typecheck-passed','test-running','test-passed','git-review-running']`；
  `pending-approval` / `rejected` / `revoked` / `*-failed` / `git-review-blocked` 一律
  `QUALITY_GATE_NOT_APPROVED`，`closed` 一律 `QUALITY_GATE_SESSION_INVALID`。
- 会话事件链自校验：`seq` 连续、`prevEventDigest` 相链、`eventDigest` 可复算、`reviewDigest` 与
  `session.reviewDigest` 一致、末事件 `to === session.state`、`session.digest` 可复算；
  篡改即 `QUALITY_GATE_SESSION_INVALID`。
- `evaluateCheck` 每次只允许 `check === CHECKS[gate.checks.length]`；`outcome` 只允许
  `passed` / `failed` / `blocked`；`passed` 且为最后一项时 `status='passed'` 并附
  `handoff = { mergeAction:'human-only; not performed', reason, reviewDigest, gateId, checkCount, assertionDigest }`，
  否则 `status='blocked'`（等待下一项）；`failed` → `status='failed'`；`blocked` → `status='blocked'`。
  每条 check 记录含 `seq`、`check`、`actor`、`outcome`、`summary`、`evidenceRefs`、`genesis`、
  `prevCheckDigest`、`checkDigest`（`sha256Hex(canonicalJson(checkWithoutDigest))`，首条前驱为 64 个 0）。
- `runQualityGate` 每次执行**下一项**待跑关卡：先 `assertionGuard` 校验，再取 `runners[check]`；
  缺 runner 或异常 → `QUALITY_GATE_STEP_UNAVAILABLE`；runner 返回 `{outcome,...}` 后经
  `evaluateCheck` 写链；调用方重复调用直至 `status='passed'` 或阻断。

### 3.3 重放与错误码

`replayChecks(checks, expectedDigest?)` 重放 check 链：校验 `seq` 连续、关卡顺序、摘要链与复算、
`genesis` 一致、状态派生与 `expectedDigest`；任何篡改或状态不一致抛 `QUALITY_GATE_CHAIN_INVALID`
或 `QUALITY_GATE_STATE_INVALID`，成功返回 `{ gate, digest }`。

`QUALITY_GATE_ERROR_CODES` 集中定义：核心 `QUALITY_GATE_REQUEST_INVALID`、
`QUALITY_GATE_SESSION_INVALID`、`QUALITY_GATE_REVIEW_INVALID`、
`QUALITY_GATE_REVIEW_DIGEST_MISMATCH`、`QUALITY_GATE_NOT_APPROVED`、
`QUALITY_GATE_STATE_INVALID`、`QUALITY_GATE_CHAIN_INVALID`、
`QUALITY_GATE_EVIDENCE_INVALID`、`QUALITY_GATE_ASSERTION_DECISION_REQUIRED`、
`QUALITY_GATE_ASSERTION_WEAKENED`、`QUALITY_GATE_STEP_UNAVAILABLE`、
`QUALITY_GATE_MERGE_FORBIDDEN`、`QUALITY_GATE_INTERNAL_ERROR`，以及传输层
`QUALITY_GATE_BODY_TOO_LARGE`、`INVALID_REQUEST_BODY`、`METHOD_NOT_ALLOWED`、`NOT_FOUND`。

## 4. HTTP handler（集成者在 `/api/` 会话 token 闸门后挂载）

`createQualityGateHandler({ runners?, store? })` 返回 `(req,res)=>Promise<boolean>`：
非 `/api/quality-gate` 族路径返回 `false`；`store` 默认为内存 `Map`；HTTP 侧只用预注入 `runners`，
不接受 body 注入 runner 代码。

| 路由 | 方法 | 行为 |
|---|---|---|
| `/api/quality-gate/contract` | GET | 200 `describeQualityGateContract()` |
| `/api/quality-gate/gates` | POST | body `{session,review,assertionDecision?}` → 201 `gate` |
| `/api/quality-gate/gates/:id` | GET | 200 当前 `gate` |
| `/api/quality-gate/gates/:id/checks` | GET | 200 `{gateId, checks, digest}` |
| `/api/quality-gate/gates/:id/run` | POST | body `{actor}`；执行预注入 runner 的下一项关卡 → 200 `gate` |
| `/api/quality-gate/gates/:id/force-pass` | POST | 恒 403 `QUALITY_GATE_MERGE_FORBIDDEN` |
| `/api/quality-gate/merge` | POST | 恒 403 `QUALITY_GATE_MERGE_FORBIDDEN` |
| 其余族内路径 / 错方法 | * | 404 `NOT_FOUND` / 405 `METHOD_NOT_ALLOWED` |

403 码：`QUALITY_GATE_MERGE_FORBIDDEN`；其余已知客户端码 400；未知异常 500
`QUALITY_GATE_INTERNAL_ERROR`。错误响应仅 `{error: code}`；响应头 `Content-Type: application/json; charset=utf-8`、
`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`；body 上限 1MB。

**端口口径**：文档与测试一律写「默认端口（ATS_PORT）」，禁止硬编码端口字面量；
IT 用 `tests/helpers/free-port.mjs` 的 `freePort()` + `ATS_DATA_DIR` + `ATS_PORT` 隔离，
以 `http.createServer(createQualityGateHandler(...))` 测真实 HTTP（本泳道不改 `server/index.mjs`）。

## 5. 测试、负控与证据纪律

- **UT** `tests/ats409-quality-gate.test.mjs`：确定性 gateId/digest、三项顺序闸门、缺 runner 不静默通过、
  runner 失败阻断下游、assertionDecision 缺失/弱化阻断、reviewDigest 绑定与换审查失效、
  `replayChecks` 防篡改、恒拒 forcePass/merge、handler 路由/错误码/脱敏/body 上限/500 脱敏。
- **IT** `tests/ats409-quality-gate-it.test.mjs`：真实 ATS-405 planner → generator → ATS-406 worktree →
  ATS-407 review → ATS-408 approval → ATS-409 quality gate 全链；注入真实 runners
  （`node --check` 语法/lint 检查、`node --test` 在 `os.tmpdir()` 隔离目录真跑受控复测、
  只读类型/结构检查），「无弱化」与「有弱化」两种 assertionDecision 对照；
  断言主仓库 HEAD/文件树逐字节不变、无 commit 产生、fetch 计数 0、事件链与 checks 重放一致、
  所有响应无绝对路径；真实 HTTP 用 `freePort()` + `ATS_DATA_DIR` + `ATS_PORT`。
- **注入负控** `tests/ats409-mutation.test.mjs`：在 `os.tmpdir()` 临时副本注入缺陷，每项核心断言红/绿成对
  （未变异树全绿）。Windows `core.autocrlf=true` 检出为 CRLF，变异锚点匹配前统一规范化临时副本行尾为 LF：

  | 编号 | 注入缺陷 | 期望 |
  |---|---|---|
  | M1 | 顺序闸门失效 | 跳过 lint 直接跑 controlled-retest 被接受（红） |
  | M2 | 缺 runner 静默通过 | 无 runner 时关卡通过（红） |
  | M3 | runner 失败仍进下游 | lint 失败后仍进入 typecheck（红） |
  | M4 | assertionDecision 缺失当无弱化 | 无判定仍跑通三项（红） |
  | M5 | 弱化仍判 passed | weakened 判定仍产出 passed（红） |
  | M6 | reviewDigest 绑定失效 | 错 digest 的门被创建（红） |
  | M7 | replay 不覆盖状态 | 篡改 check 状态仍通过 replay（红） |
  | M8 | forcePass 放行 | forcePass / `/force-pass` 不拒绝（红） |
  | M9 | merge 放行 | merge / `/merge` 不拒绝（红） |
  | M10 | gate.digest 不覆盖内容 | 篡改关卡内容 digest 不变（红） |
  | M11 | handler 回显绝对路径 | 响应含 canary 绝对路径（红） |
  | M12 | 错误脱敏失效 | 500 响应含内部 canary 消息（红） |

- **探针** `tools/ats409-probes/probe-quality-gate.mjs`：只读实测 ≥6 项，末行 `PROBE pass: N / N`。
- **静态守护** `tools/ats409-probes/no-force-pass.mjs`：扫描 `server/ai/quality-gate/**`，禁止
  `fs.writeFile` / `git commit` / `git merge` / `git push` / `execSync` / `spawn` 等写操作；
  正控 `POSITIVE_EXIT 0`、`--inject` 负控 `INJECT_EXIT 1` 且退出码 1。

## 6. 证据日志与 WBS 更新器

`docs/evidence/ATS-409/` 五个日志均由真实命令产出，头部写 commit 锚点、`node --version`、
`process.platform`：`01-probe.log`（`PROBE pass: N / N`）、`02-ut.log`（`# pass N`）、
`03-it.log`（`# pass N`）、`04-mutation.log`（`# pass N`）、
`05-static-guard.log`（`POSITIVE_EXIT 0` / `INJECT_EXIT 1`）。

`tools/update_wbs_ats409.py` 仿 `tools/update_wbs_ats408.py`（surgical XML patch，禁 openpyxl 重存），
从上述 5 个已提交日志读取数字（缺日志即拒写）；写 ATS-409 行为 `待审核` / `1` / `0`，
T 列带 `【ATS-409】` 标记并如实写明未验证项；幂等、任意顺序不降级、`--xlsx` 副本自验通过；
**本泳道不在真实 `docs/WBS.xlsx` 上运行**。

## 7. 明确不做（诚实边界）

- 不做泳道 B 的 `ai-assertion-guard/v1` 实现与 `server/index.mjs` 路由接线；handler 导出即交付面，
  真实 Bridge 路由接线与接线回归属集成者。
- 不改前端组件、任何已有测试或工作簿；不执行真实浏览器 ST、不使用真实外部模型服务或网络。
- 主工作区零写入；真实命令执行由 IT 注入 runner 在 `os.tmpdir()` 完成，`passed`
  仅代表人工合入交接，绝不代表自动提交或合并。
