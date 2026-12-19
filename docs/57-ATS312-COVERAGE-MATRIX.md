# ATS-DD-057 UT/IT/ST 覆盖矩阵、缺口与报表导出（ATS-312｜S3 / v0.3.0｜前端+图谱）

- 文書 ID: ATS-DD-057
- 対応 WBS: ATS-312（S3 / v0.3.0 / 前端 / FE，P1，6 人日）
- 対応 WBS 验收原文: 「测试追踪矩阵 UI；按需求统计覆盖/未验证/失败；总数能复算」
- 前置: ATS-309（增量校验+影响评估，`server/traceability/impact.mjs`，已完成）、
  ATS-307（追踪图 model/builder/query）
- 状態区分の凡例: `IMPLEMENTED` = 代码已实现且有实测证据 / `DESIGNED` = 仅设计未实现
- 本书的中心命题: **覆盖矩阵的每个总数都必须能从它自己的明细行复算出来。
  一个对不上账的矩阵不是报表，是谎言。** 因此「对账」（reconciliation）不是
  附注，而是矩阵数据结构的一等字段；失败的需求永远不许被计成覆盖。

---

## 1. 目的与完成定义

| # | 完成定义 | 本书該当箇所 | 状態 |
|---|---|---|---|
| AC-1 | 按需求统计三态：覆盖（有关联测试且最近运行通过）/ 未验证（无运行或环境阻断）/ 失败（最近运行失败） | §3 / `buildCoverageMatrix()` | IMPLEMENTED |
| AC-2 | 矩阵总数能从明细复算（对账断言）；对不上账必须可见地变红 | §4 / `reconcileCoverage()` | IMPLEMENTED |
| AC-3 | 报表导出：机读 JSON + 人读 CSV / MD | §5 / `coverageJson/Csv/Md()` | IMPLEMENTED |
| AC-4 | 可接线的 HTTP handler（`(req,res)=>boolean`，路径 `/api/coverage*`，不改 `server/index.mjs`） | §6 / `createCoverageHandler()` | IMPLEMENTED |
| AC-5 | 测试追踪矩阵 UI（组件以导出交付，集成者接线；不改 page.tsx/globals.css） | §7 / `CoverageMatrix.tsx` | IMPLEMENTED（静态断言；浏览器渲染 ST 未验证，见 §9） |
| AC-6 | 变异负控：总数不可复算必须变红；失败被计为覆盖必须变红 | §8 | IMPLEMENTED |

## 2. 为什么 ATS-307 的 coverageReport 还不够

ATS-307 的 `coverageReport()` 按 `bestCoverage` 汇总——**曾经**有一次通过就算
`verified`。这回答的是「链条曾经走到过哪里」。ATS-312 问的是另一个问题：
**现在**这条需求处于什么状态？

* 一个用例上个月通过、昨天失败了，`bestCoverage` 仍说 `verified`。对今天
  要做发布判断的读者，这是误导：最近一次运行失败了。
* 一个用例从未运行（或引擎没有报告结果——环境阻断），它不是覆盖，也不是
  失败，它是**未验证**。三态必须分开，不许把「没跑过」混进「跑过了」。
* 矩阵给谁看？给要核对的人。所以每一行必须带明细（哪些用例、最近一次运行
  是谁、结果是什么），总数必须能从明细复算——`reconcileCoverage()` 就是
  这个复算本身，它独立于汇总代码重新推导每行的判定与总数。

因此本任务**不改** `bestCoverage`（那是 307 的语义，回归保持绿），而是在
`server/traceability/coverage.mjs` 里新建一层「最近运行」语义的矩阵。

## 3. 判定规则（closed、可复算）

### 3.1 一个用例的最近执行

用例的執行來自 `attempted` 边（testcase → run）。对每条边：

1. **结果方言与 builder 完全一致**（`attemptOutcome` 的同一套规则）：
   边上 `ok:true/false` → passed/failed；`status` 为 `passed/expected` →
   passed，`failed/unexpected` → failed；其余 → **unknown**。
   unknown 不是 passed——引擎没报告就是没报告。
2. **「最近」的排序键**是 run 节点的 `startedAt ?? finishedAt ?? ''`
   （ISO 字符串，字典序即时间序）。transcript 型 run 没有时钟，排序键为
   `''`，排在任何带时间戳的 run 之后（即更旧）。
3. **并列最大时间戳的 run 全部计入最近组**（不做任意的 key 决胜——那会
   让「最近」依赖文件遍历顺序）。最近组的结果聚合：任一 failed → failed；
   否则任一 unknown → unknown；否则 passed。**失败不被并列的通过掩盖。**

用例状态：

| 最近执行 | 用例状态 | 理由码 |
|---|---|---|
| 无 attempted 边 | `unverified` | `no-run`（目录里连用例都没有则 `no-testcase`） |
| failed | `failed` | `latest-run-failed` |
| unknown | `unverified` | `outcome-unknown`（环境阻断/引擎未报告） |
| passed | `covered` | `latest-run-passed` |

### 3.2 一个需求的三态

| 条件（按序判定） | 需求判定 |
|---|---|
| 任一关联用例最近失败 | `failed`（失败优先——不许被其它用例的通过冲淡） |
| 有关联用例且**全部**用例最近通过 | `covered`（严格口径：部分通过=部分未验证） |
| 其余（无用例 / 有的用例没跑 / 结果 unknown） | `unverified` |

每行携带 `cases[]` 明细（testcase、present、level、state、reason、outcome、
latestRun{uid,key,status,at}、executions 次数）与 307 的 `gaps`，读者可以从
明细独立重推判定。另附 `byLevel`（UT/IT/ST/其它各级的用例三态计数）——
WBS 标题「UT/IT/ST 覆盖矩阵」的级别视图。

## 4. 对账：总数能复算

`reconcileCoverage(matrix)` **不信任汇总字段**：

1. 对每行，从 `row.cases` 的明细按 §3.2 规则重推判定，与 `row.bucket` 比对；
2. 从各行重推的判定重计总数，与 `matrix.totals` 比对；
3. 输出 `{ok, mismatches:[{kind:'bucket-mismatch'|'total-mismatch', ...}]}`。

`buildCoverageMatrix()` 把对账结果作为一等字段 `reconciliation` 随矩阵返回。
任何一处对不上，`ok:false` 且逐项指名——矩阵自己声明自己不可信。

## 5. 报表导出（一个方言）

三个序列化器都是**纯函数**，输入同一个矩阵对象：

* `coverageJson(matrix)` —— 机读：`JSON.stringify(matrix, null, 2)`。矩阵
  本身是确定性构建（行按 requirement 排序、用例按 key 排序），同一棵树两
  次导出字节一致。
* `coverageCsv(matrix)` —— 人读/表格：**一行一个（需求, 用例）对**，列
  `requirement,title,bucket,testcase,present,level,state,outcome,latest_run,latest_at,executions`；
  无用例的需求输出一行空 testcase。bucket 逐行重复，读者按 bucket 去重
  计数即可复算总数。RFC4180 转义（逗号/引号/换行）。
* `coverageMd(matrix)` —— 人读：总数表 + 对账声明 + 按级别表 + 逐需求
  明细表。对账不一致时 MD 顶部显式写「对账不一致」并列出 mismatch。

## 6. HTTP handler（集成者接线）

`createCoverageHandler({ store, root })` 返回 `(req,res)=>Promise<boolean>`，
风格与 `createImpactHandler` 相同：处理了返回 true（响应已写），否则 false。
**本任务不改 `server/index.mjs`**。集成者在 `/api/` 会话闸门之后挂：

```js
const coverage = createCoverageHandler({ store, root: ROOT });
// try 块内、既有路由之前：
if (await coverage(req, res)) return;
```

| 路由 | 语义 |
|---|---|
| `GET /api/coverage` | 矩阵 JSON（含 totals/byLevel/reconciliation） |
| `GET /api/coverage/export?format=json\|csv\|md` | 导出信封 `{format, mediaType, filename, content}` |
| 其它 `/api/coverage/*` | 404 `NOT_FOUND`；错误方法 405；未知 format 400 `COVERAGE_UNKNOWN_FORMAT` |

**导出为什么是信封而不是裸文件**：Bridge 的会话闸门只认
`X-ATS-Token` 请求头（`server/index.mjs` 的既有规则），浏览器无法用
`window.open`/`<a href>` 带头下载。前端 `lib/api.ts` 的 `api()` 只解析
JSON。所以导出端点返回 JSON 信封，`content` 是**文件的精确字节**（序列化
器输出原样），前端用 Blob 落盘。CLI 读者 `jq -r .content` 即得原文件。
一个方言：文件内容只由 §5 的序列化器产生，前端不重复实现序列化。

错误一律编码（`COVERAGE_*`），内部异常脱敏为 `COVERAGE_INTERNAL_ERROR`
（不回显内部消息/绝对路径——Bridge 的脱敏规则）。

## 7. 矩阵 UI（CoverageMatrix.tsx，导出交付）

`apps/studio/app/components/CoverageMatrix.tsx`，`'use client'`，数据经
`lib/api.ts` 的 `api()`（Bridge 默认端口 ATS_PORT，组件内不出现端口字面量）：

* 总数条：覆盖/未验证/失败/共 N，以及**对账徽标**（一致=绿字「对账一致」；
  不一致=红字「对账不一致」+ 逐条 mismatch——不许静默）。
* 按级别（UT/IT/ST）小表。
* 按判定筛选（全部/覆盖/未验证/失败）。
* 矩阵表：需求 | 标题 | 判定 | 用例明细（可展开：状态/结果/最近运行/执行次数）。
* 导出按钮 JSON/CSV/MD：调 §6 导出端点，用信封的 `filename`+`content`
  构造 Blob 下载。组件只读（无非 GET 请求），样式全部内联，不改
  page.tsx / globals.css。集成者挂 `<CoverageMatrix />` 即可。

## 8. 测试与负控落点

* `tests/ats312-coverage.test.mjs`（UT）：夹具（`tools/ats312-probes/fixture.mjs`）
  覆盖六类需求——全通过 / 旧败新过（最近通过=覆盖）/ 旧过新败（最近失败=
  失败）/ 从未运行 / 无用例 / 结果 unknown（环境阻断）；transcript 与
  runtime 混合排序；对账；三个序列化器的形状与 CSV 转义；JSON 确定性。
* `tests/ats312-coverage-it.test.mjs`（IT）：导出 handler 挂**真实 HTTP**
  mini bridge（token 闸门→handler→fallback，与集成者挂载方式一致，
  `tests/helpers/free-port.mjs` 取端口）。全链：夹具→GET 矩阵→对账→
  三种格式导出→CSV 明细行数与矩阵复算一致；401/400/404/405/500 脱敏。
* `tests/ats312-coverage-ui.test.mjs`：组件静态断言（仓库无 node_modules，
  仿 ATS-211/411 的静态守卫风格）。
* `tests/ats312-coverage-mutation.test.mjs`（负控，读源码锚点替换，
  **CRLF 归一化**后匹配）：
  * M1 总数改为不可复算（covered 计成行数）→ `reconcileCoverage` 必须红；
  * M2 失败被计为覆盖（failed 分支并入 covered）→ 行判定守卫必须红；
  * M3 「最近」排序被去掉（取首个 run）→ 旧过新败被误判覆盖，守卫必须红；
  * M4 对账被短路（恒 ok）→ 注入篡改 totals 后必须红。
  每个变异双向断言：变异体失去性质、真实模块保持性质。

## 9. 边界与未验证项（如实）

* 组件浏览器渲染 ST：本泳道无 node_modules / 无浏览器环境，TSX 未经编译
  与类型检查，只有静态断言。**未验证**，复现步骤见证据 README。
* handler 挂载后的真实 Bridge 进程路由：`server/index.mjs` 属集成者，
  本任务 IT 为模块级 handler 的真实 HTTP 全链。挂载后端到端未实测。
* transcript 型 run 无时钟：并列时间戳的聚合规则（§3.1）是设计决定，
  不是对真实执行时序的还原；带 `startedAt` 的 runtime run 恒优先。