# ATS-210 内置 Git Diff 审查与禁止静默提交

- 任务：ATS-210（S2 / P0，5 人日，工作流 Git，负责人 FE）
- 依赖：ATS-112（本轮已完成，提供原子保存与乐观锁）、ATS-204（待审核 100%，提供稳定 UID 与身份映射）
- 完成定义（`docs/WBS.xlsx`「开发WBS」第 31 行）：**编辑前后 diff 可审阅；未确认不保存；无自动 commit**
- 需求：FR-019；详设依据 `docs/04-DETAILED-DESIGN.md` §403（P1 流程 `proposal → reviewer → diff → compile/tests → human approval → Git`）
- 状态：`DESIGNED` → 本轮实现

## 1. 现状与缺陷

| 环节 | 修复前 | 修复后 |
|---|---|---|
| 编辑前后 diff | 前端 `draft` 与 `source.content` 只在内存比较，无统一 diff 视图，也无服务端背书 | 服务端按 `baseHash` 对应内容与待写内容生成只读 unified diff，前端以同一份 diff 呈现 |
| 保存确认 | 点「保存」即 `PUT /api/projects/:id/source`，无确认步骤 | 服务端要求 review token；无 token / token 与内容不符一律 `REVIEW_REQUIRED`(400)，前端须显式确认后才带 token 写入 |
| 自动 commit | 无代码路径执行 git 写命令，但也没有**机制**阻止后来引入 | 静态检查守护：服务端与写入路径出现 `git add/commit/push` 调用即变红 |

保存入口 `PUT /api/projects/:id/source` 直接调用 `writeSource(project, file, content, baseHash)`；`baseHash` 已是 ATS-112 的乐观锁基准，但**乐观锁只防陈旧覆盖，不防「没让人看过就写」**。本任务在它与前端之间插入一层审查闸，不改动 `writeSource` 的原子提交语义。

## 2. 服务端契约

### 2.1 只读 diff 接口

`POST /api/projects/:id/source/review`

请求：`{file, content, baseHash}`。处理：

1. 用 `readSource(project, file)` 取当前已保存内容，与 `baseHash` 比对；不一致返回 `STALE_EDIT_CONFLICT`(409)（与 ATS-112 一致）。
2. 计算 `unifiedDiff(current, content)`，返回 `{file, diff, hunks, token, expiresAt}`。
3. `token` 是一次性、短期（默认 120s）确认令牌，绑定 `{file, contentHash, baseHash, projectId}` 的摘要，用服务端内存 Map 保存；不落盘、不进 URL、不进日志。
4. 该接口**只读**：不写仓库、不调 `writeSource`、不执行任何 git 命令。

统一 diff 在无第三方依赖前提下实现（逐行 LCS，`@@ -a,b +c,d @@` 头 + 上下文行），保留原行尾，超过 1MB 内容沿用 ATS-112 的体积上限。

### 2.2 带确认的写入

`PUT /api/projects/:id/source` 增加 `confirmToken` 字段：

- `b.confirmToken` 缺失或与内存中的令牌绑定不符 → `REVIEW_REQUIRED`(400)，响应体 `{"error":"REVIEW_REQUIRED"}`，**不触碰文件**。
- 令牌校验通过 → 消费令牌（一次性）后调用 `writeSource(project, file, content, baseHash)`；返回体保持 `{file, hash, changed}` 不变。
- 令牌在 `writeSource` 之前消费：即使写入因 `STALE_EDIT_CONFLICT` 失败，令牌也作废，必须重新 review（避免拿旧 diff 反复重试）。

错误码映射沿用 ATS-112 的窄作用域分支，新增 `REVIEW_REQUIRED` → 400；`STALE_EDIT_CONFLICT` 仍为 409。其它错误行为逐字不变。

### 2.3 禁止自动 commit

`server/index.mjs` 现有 `gitRead()` 只跑 `git log` / `git diff`。本任务新增**静态守护** `tools/ats210-probes/no-auto-commit.mjs`：扫描服务端源码，任何 `spawn*/exec*` 的参数中出现 `git add` / `git commit` / `git push` / `git tag` 即 `RESULT: DEFECT`。`tools/ats401-probes/probe-git-apply-*` 已证明「提案 diff 只审不写」的边界可机读复核，本守护沿用同一思路，覆盖**写入路径不越界到 Git 写操作**。

## 3. 前端契约

`apps/studio/app/page.tsx` 的 `save()` 改为两步：

1. `review()` → `POST /api/projects/:id/source/review` 得到 `{diff, token}`；打开审查对话框，展示 unified diff、变更行数与「确认写入 / 取消」。
2. 只有点「确认写入」才 `PUT /api/projects/:id/source` 并带 `confirmToken`；取消或关闭对话框不产生写入。
3. 对话框状态与 `draft` 绑定：若 `draft` 在审查期间变化，令牌绑定的 `contentHash` 不再匹配，服务端拒绝，前端提示「内容已变更，请重新审查」。
4. Ctrl+S 走同一入口，不绕过审查。
5. 保存成功提示保留「未自动 Git commit」字样；审查对话框明确写「仅写入工作区，不会创建 commit」。

## 4. 状态机

```
draft 编辑
   │ 点保存 / Ctrl+S
   ▼
review (POST /source/review) ── STALE ──▶ 提示刷新，不写入
   │ 200 {diff, token}
   ▼
审查对话框（diff 展示）
   ├─ 取消 ──────────────────────▶ 不写入
   ├─ draft 变化 ────────────────▶ 令牌失效，需重新 review
   └─ 确认写入
        ▼
PUT /source {confirmToken}
   ├─ REVIEW_REQUIRED ───────────▶ 不写入
   ├─ STALE_EDIT_CONFLICT ───────▶ 不写入，令牌作废
   └─ 200 {hash} ────────────────▶ 更新 source，提示未 commit
```

## 5. 测试与负控

| 用例 | 断言 |
|---|---|
| UT-ATSDIFF-01 | `unifiedDiff('a\nb\n','a\nc\n')` 含 `-b` 与 `+c`，头为 `@@` |
| UT-ATSDIFF-02 | 相同内容 diff 为空、`changed:false` |
| UT-ATSDIFF-03 | 超 1MB 内容被拒，与 ATS-112 上限一致 |
| IT-ATS210-01 | review 返回 diff 与 token，磁盘文件未变 |
| IT-ATS210-02 | 无 `confirmToken` 的 PUT → 400 `REVIEW_REQUIRED`，文件未变 |
| IT-ATS210-03 | 带有效 token 的 PUT → 200，内容/哈希正确 |
| IT-ATS210-04 | token 绑定内容：改 content 后复用 token → 400 |
| IT-ATS210-05 | token 一次性：同一 token 第二次 PUT → 400 |
| IT-ATS210-06 | review 时 `baseHash` 陈旧 → 409，不签发 token |
| IT-ATS210-07 | 服务端响应与审计中不含仓库绝对路径（沿用 ATS-112 脱敏） |
| 静态守护 | `no-auto-commit.mjs` 对当前源码 OK；注入 `git commit` 后必须 DEFECT（变异负控） |
| 前端负控 | 审查对话框存在且「取消」不触发 PUT（用真实浏览器探针断言网络请求） |

全量 `npm test` 失败数不得超过基线 8 项（`docs/39-DEV-WBS-2026-12-W2.md` §0）。

## 6. 证据与边界

- 证据入口：`tools/ats210-probes/collect-evidence.sh`；每份日志头写 commit / 命令 / 平台。
- 采集顺序：UT → IT（真实 Bridge）→ 静态守护正/负控 → 前端 ST → ATS-301 门禁 → WBS 同步 → 校验和。
- 已知边界：本任务不实现提案落地（diff 应用/expected 更新/Git 提交），那是 ATS-211 之后的工作；模型输出仍不写仓库。审查闸是「写入工作区前的人工确认」，不是「Git 提交审批」。
