# 59-ATS315-CONTROLLED-WRITEBACK.md ｜ 受控图形步骤改动 → Diff → 编译校验 → 人工审查 → 应用

> **WBS**：ATS-315 ｜ 阶段 S3 / v0.3.0 ｜ 工作流 编辑 ｜ 主责 BE（Node Bridge）
> **关联要件**：FR-022 ｜ **前置依赖**：ATS-314（受控子集判定器）、ATS-211（冲突恢复）、ATS-210（审查闸模式）
> **交付物**：图形编辑最小闭环（`server/edit/writeback.mjs`）
> **验收标准**：仅白名单步骤可反写；注释/未知代码不丢失；需人工审查
> **实测证据**：`docs/evidence/ATS-315/`

---

## 1. 这个问题是什么

ATS-314 交付了**判定器**：它回答「哪些步骤在受控子集内」。它明确拒绝被
误认为写回器（`server/edit/ast-subset.mjs` 开头写明：写回是 ATS-315 的
职责）。本任务交付**写回器**：把图形界面上的结构化步骤改动（step patch）
反写进源码，且满足三条验收：

1. **仅白名单步骤可反写**——改动目标必须是判定器报为 `controlled` 的
   步骤；白名单外一律**结构化拒绝**（带错误码与原因），不静默跳过。
2. **注释/未知代码不丢失**——反写只替换白名单步骤对应的源码区间，
   其余字节**逐字保留**（含注释、空行、未知语句、原行尾 CRLF/LF），
   并有**往返保真断言**兜底。
3. **需人工审查**——产出是「待审查提案」（diff + 一次性 token），
   **不直接写盘**；确认后才应用；未确认应用必须被拒绝。

## 2. 边界（先说不做什么）

| 不做 | 理由 |
|---|---|
| 不改 `server/index.mjs` / `server/core.mjs` | 泳道独占纪律；handler 以 `(req,res)=>Promise<boolean>` 导出，由集成者按 §7 接线 |
| 不支持拖动**分组**（`test.step`）整体删除/移动 | 组体含嵌套步骤与注释，需要体级分析；v1 结构化拒绝 `STEP_KIND_NOT_REMOVABLE` |
| 不支持**插入**断言/分组步骤 | 断言 actual 是运行期值、分组 body 是回调，无法从静态 JSON 渲染；拒绝 `STEP_KIND_NOT_INSERTABLE` |
| 不支持改写断言 actual 侧 / 回调参数槽 | 判定器已声明 runtime 槽；拒绝 `ARGUMENT_NOT_EDITABLE` |
| 不做 UI（画布接线） | 集成者/前端泳道职责；本任务交付到 HTTP handler 面 |
| 不做 Git 提交 | 沿用 ATS-210 边界：只写工作区，无任何 git 写命令 |
| 不用 TypeScript AST | 与 ATS-314 同一事实：Bridge 零第三方依赖；校验策略见 §5 |

## 3. 结构化 step patch 模型

提案输入：`{file, baseHash, patches}`。`baseHash` 是源码内容的 SHA-256
（与 `core.readSource().hash` 同一算法），把提案绑定到**确切的一份字节**。

每个 patch 以**锚点**定位步骤：`anchor: {line, column, api?}`——即
ATS-314 报告里步骤的 1-based 行 / 0-based 列（链首记号位置）。锚点找不到
→ `STEP_ANCHOR_NOT_FOUND`；`api` 与实际不符 → `STEP_API_MISMATCH`。
源码在提案与确认之间变了 → `baseHash` 失配 → `STALE_EDIT_CONFLICT`
（带 `serverHash`，沿用 ATS-211 恢复语义：重新 GET source → 重新提案）。

四种操作（闭集）：

| op | 语义 | 约束 |
|---|---|---|
| `update` | 替换步骤的静态参数：`args:[{index,value}]`（合并下标空间）与/或 `locatorArgs:[{index,value}]` | 目标必须 `controlled`；槽位必须在白名单 `staticArgs` 且非 runtime；value 必须是静态 JSON 值（string/finite number/boolean/null/数组/纯对象，递归静态） |
| `remove` | 删除步骤所在的**整行语句**（含缩进与行尾符） | 目标必须 `controlled` 且非分组；语句必须独占行（前缀/后缀只有空白，前后无其他语句），否则 `STATEMENT_NOT_ISOLATED`；语句文本含注释 → `REMOVE_WOULD_DROP_COMMENT` |
| `insert` | 在锚点步骤所在行**之后**插入一个新白名单步骤行：`step:{api,args?,locator?}` | api 必须在 `WHITELIST` 且 kind ∈ {navigate, click, input}；渲染行自校验：`analyseSource` 必须恰好报 1 个 `controlled` 步骤且 api 一致；缩进与行尾符复制锚点行 |
| `move` | 把步骤所在整行**逐字**移动到另一锚点行之后：`after:{line,column}` | 源必须 `controlled` 且非分组、语句独占行；两锚点 `nesting` 必须相同（不跨回调层级移动）；移动文本逐字保留（行内注释随行走，不丢失） |

参数值渲染 `renderStaticValue`：先验证静态 JSON（拒绝 undefined、函数、
NaN/Infinity、非纯对象、循环、超深），再 `JSON.stringify`，再**用判定器
自己的词法器回读**（`isStaticRange` 必须为真）——渲染器与判定器共用同一
静态规则，渲染不出判定器不认的东西。

## 4. 保真：只替换白名单区间，其余逐字

`ast-subset.mjs` 扩展（本泳道独占）：每个步骤新增**字符偏移**字段——
`span:{start,end}`（整个步骤表达式）、`argumentSpans`、
`locatorArgumentSpans`。既有字段与判定逻辑逐字不变（ATS-314 回归护住）。

反写是**区间拼接**（splice）：把每个 patch 编译成
`{start,end,text}` 编辑区间，排序后检查互不重叠（边界相接的插入允许），
未触及区间用 `source.slice()` 逐字拷贝。随后做**往返保真断言**：把编辑
逆序回退到 after 上，必须**逐字节**还原 before；不等 → `FIDELITY_CHECK_FAILED`，
拒绝产出。

注释保护的三道闸：
1. `remove`/`move` 要求语句独占行——行尾注释、行前注释都会导致结构化拒绝；
2. 被删除/替换的区间文本先过**注释扫描器**（字符串/模板感知的状态机）——
   区间内有注释即拒绝（`REMOVE_WOULD_DROP_COMMENT` / `UPDATE_WOULD_DROP_COMMENT`）；
3. 往返保真断言兜底：任何未声明的字节变动（包括注释丢失）都过不了。

## 5. 编译/结构校验（失败拒绝产出）

`verifyWriteback({before, after, applied, plan})` 四道闸，顺序执行：

1. **往返保真**（§4）。
2. **结构**：`lex(after).ok`、括号配平（深度不为负、归零）、
   `analyseSource(after)` 无词法错误 → 否则 `STRUCTURE_CHECK_FAILED`。
3. **步骤锚点完整性**：容器（test/describe 标题）逐一不变；只读步骤的
   `(chain, reason)` 多重集逐一不变（未知代码一个都不能少）；受控步骤数
   恰好等于 `before受控数 − removes + inserts` → 否则 `ANCHOR_CHECK_FAILED`。
4. **Node 可解析性**：对 before 与 after 各跑一次
   `node --check <tmp>.mjs`（ESM 语法解析，不执行任何代码，零依赖）。
   规则：**before 可解析而 after 不可解析 → `SYNTAX_CHECK_FAILED` 拒绝**；
   before 本身含 TS 专有语法而不可解析（Bridge 无 TS 编译器，与 ATS-314
   同一事实）→ 记 `nodeCheck:'not-applicable'`，由 1–3 道结构闸承担，
   **如实记录，不冒充编译通过**。结果按内容摘要缓存，避免重复起进程。

## 6. 人工审查闸（仿 ATS-210 一次性绑定语义）

模块级提案存储（内存 Map，不落盘、不进 URL、不进日志）：

- `propose`：只读。读盘 → 校验 `baseHash` → 应用 patch → 四道校验 →
  `core.unifiedDiff(before, after)`（只读 import，禁改 core）→ 签发
  一次性 token（`crypto.randomBytes(24).toString('hex')`，默认 120s TTL），
  绑定 `{projectId, file, baseHash, afterHash}`，提案字节随 token 存放。
  响应 `{file, diff, hunks, changed, token, expiresAt, baseHash, afterHash, checks, applied}`。
- `confirm`：校验 token（存在/未过期/项目与文件一致）→ 不符
  `REVIEW_REQUIRED`(400)，**不触碰文件**；符合 → **先消费 token 再写**
  （失败也不留可复用 token）→ 重读盘校验 `baseHash`（外部改动 →
  `STALE_EDIT_CONFLICT` 409 + `serverHash`，token 已作废，恢复必须重新提案）
  → `core.writeSource(project, file, after, baseHash)`（ATS-112 原子
  rename + 提交点乐观锁复核）。**写出的字节就是审过的字节**（afterHash 绑定）。

无 token / 假 token / 过期 / 复用 / 换文件 / 换项目 → 一律拒绝。
`propose` 全程只读（IT 以整树摘要断言磁盘未动）。

## 7. handler 契约与接线（集成者做，本任务不改 index.mjs）

```js
import { createWritebackHandler } from './edit/writeback.mjs';
const writeback = createWritebackHandler({
  getProject: (id) => store.projects.find((p) => p.id === id),
});
// 在 /api/ 会话 token 闸之后、现有路由之前：
if (await writeback(req, res)) return;
```

| 路由 | 语义 |
|---|---|
| `POST /api/projects/:id/writeback/propose` `{file,baseHash,patches}` | 只读提案：diff + 一次性 token |
| `POST /api/projects/:id/writeback/confirm` `{file,token}` | 确认后应用（原子写） |

handler 返回 `true` 表示已应答、`false` 表示不属本模块（放行给后续路由）。
错误码闭集（400，`details` 只含锚点/api/原因，不含主机路径）；意外内部
错误统一 `WRITEBACK_INTERNAL_ERROR`(500)，不回显内部消息。文件路径规则
复用 `core.readSource/writeSource`（测试文件、项目内、体积上限），与
source 端点同一套拒绝码。

## 8. 测试与变异负控

- **UT** `tests/ats315-writeback.test.mjs`：渲染静态规则、四种操作、
  白名单/锚点/独占行拒绝、注释三道闸、CRLF/缩进/空行保真、往返、
  四道校验各自可拒、diff 内容。
- **IT** `tests/ats315-writeback-it.test.mjs`：模块级 handler 挂真实
  HTTP server（`freePort()`，禁端口字面量），全链
  patch→diff→审查→确认→应用→拒绝路径：提案只读（整树摘要）、
  一次性/过期/绑定/陈旧冲突/token 先消费、未确认写盘被拒。
- **回归**：`tests/ats314-*` 三件套只读复跑（span 扩展不得破坏判定器）。
- **变异负控** `tests/ats315-writeback-mutation.test.mjs`（读源码做锚点
  替换前 `.replace(/\r\n/g,'\n')` 归一化；副本 import 重写指向真实
  core/ast-subset，只变异 writeback）：
  | 变异 | 必须变红的性质 |
  |---|---|
  | M1 白名单闸失效 | 白名单外步骤被反写 |
  | M2 拼接丢注释 | 注释丢失（且真模块往返闸拒收该产物） |
  | M3 往返保真闸被绕过 | 未声明字节变动被放行 |
  | M4 propose 直接写盘 | 未经确认写盘 |
  | M5 token 先消费被去掉 | 复用 token 不再被审查闸拒绝 |
  | M6 过期检查被去掉 | 过期 token 被应用 |
  | M7 编译校验被绕过 | 新引入语法错误被放行 |
  | M8 锚点完整性闸被绕过 | 只读步骤被删仍放行 |
  | M9 对照 | 真模块拒绝以上全部行为 |

## 9. 证据与状态

- 采集入口 `tools/ats315-probes/collect-evidence.sh`；每份日志头写
  commit / node / platform / 命令；不产校验和日志（集成者集中算）。
- WBS 更新器 `tools/update_wbs_ats315.py`（stdlib surgical XML patch，
  数字从已提交证据日志读，缺则拒绝写；`wbs_common.totals()` 派生总览；
  `--xlsx` 副本自验：两遍幂等 + 与 218/605 任意顺序共存）。
- 状态纪律：验收三条全实测通过 → 已完成 / 100% / 剩余 0；
  边界如实注记（UI 接线属集成者、浏览器 ST 未验证、TS 源 node --check
  not-applicable 由结构校验承担）。