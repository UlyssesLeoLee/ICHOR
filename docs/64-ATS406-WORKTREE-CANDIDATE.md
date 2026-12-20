# 64｜ATS-406 Worktree 候选与可读差异（设计）

- 任务：ATS-406（S4 / v0.4.0 / Agent / P1 / 5 人日）
- 验收（WBS 原文）：**候选文件仅写隔离 worktree；失败可安全清除**。
- 前置：ATS-405（`server/ai/generator.mjs` 产出 `<intentId>.spec.mjs.draft`，
  候选区独占写入、溯源自带、默认不可执行）；ATS-210 禁止静默提交硬约束延续。
- 交付物：`server/ai/worktree/candidate.mjs`、`tools/ats406-probes/**`、
  `tests/ats406-*`、`docs/evidence/ATS-406/`、本设计。
- 泳道纪律：只新增上述文件面；**不改** `server/index.mjs`、`server/core.mjs`、
  `server/ai/generator.mjs`、`docs/WBS.xlsx` 等共享文件（WBS 更新器与
  `wbs_common.py` MARKERS 仅按集成约定另行提交）。

## 1. 问题与立场

ATS-405 已经能把 TestIntent 变成不可执行的草稿文件，但草稿仍躺在调用方给的
候选目录里。ATS-406 把这份草稿搬到**独立 Git worktree**，并给出人能读的
unified diff，供后续审批/落地环节审阅。四条硬边界：

1. **绝不自动 Git 写操作。** 本模块允许的子命令白名单只有
   `rev-parse` / `status` / `worktree list` / `worktree add` / `worktree remove`。
   不存在 `git add`（暂存）、`git commit`、`git push`、`git tag` 等路径；
   `commitCandidate()` 是**永远拒绝**的结构化入口。静态守护
   `tools/ats406-probes/no-auto-commit.mjs` 扫描源码，出现白名单外的 git
   调用即 `RESULT: DEFECT`；`--inject` 负控把 `git commit` 注入临时副本，
   守护必须变红。ATS-210 的「未确认不提交」在此继续生效。
2. **候选只写隔离 worktree。** 输入的草稿文件只读；新文件只写到刚创建的
   worktree 目录（`candidates/<fileName>`），用 `COPYFILE_EXCL` 独占创建；
   diff 也写到同一 worktree（`ats406-candidate.diff`，`flag:'wx'`）。源文件树
   逐文件摘要不变（IT 断言，`.git` 管理元数据除外——`git worktree` 本身要写）。
3. **结构化拒绝，不猜、不覆盖。** 目标已存在（目录/文件/已注册 worktree）、
   源仓库脏、非 Git 仓库、路径越界（含符号链接逃逸）、草稿缺失守卫或溯源、
   目标文件名不白名单——一律抛带 `code` 的 Error；不另名、不重试、不覆盖。
4. **失败可安全清除。** 只在「本调用刚创建且仍由 Git 注册为本 worktree」
   时执行清理：`git worktree remove --force --force <target>` 后再回收空壳目录。
   `cleanupCandidateWorktree()` 先做纯路径校验（须严格位于授权根内且不等于根、
   不等于源仓库也不在其内、也不是源仓库的祖先），再验 Git 注册，最后要求
   `.git` 是普通文件且指向本仓库 `.git/worktrees/` 条目；任一不满足即
   `WORKTREE_NOT_MANAGED`，绝不删用户目录、不把原生文件系统错误抛给调用方。

## 2. 契约（`worktree-candidate/v1`）

```js
createWorktreeService({ repoRoot, candidateRoot, worktreeRoot, now? })
  .create({ draftPath, baseCommit? }) -> Promise<result>
  .cleanup({ worktreePath })          -> { removed: true }
  .describe()                         -> 契约描述（无绝对路径/密钥）
```

- `repoRoot` / `candidateRoot` / `worktreeRoot` 必须是**绝对路径**（`now` 若传
  必须是函数），且 `worktreeRoot` 不得位于 `repoRoot` 内（避免污染源工作树）；
  `candidateRoot` 是允许读取草稿的授权根，`draftPath` 必须落在其内。
- `draftPath` / `worktreePath` 必须是非空绝对路径字符串；请求对象本身必须是
  普通对象。上述参数契约违背（缺失、非字符串、非绝对路径、`baseCommit` 非
  40 位 hex）一律在触碰文件系统/子进程之前抛
  `WORKTREE_REQUEST_INVALID`，不抛 `TypeError` 等原生错误。
- worktree 目标名确定性：`ats406-<intentId>`，由草稿溯源的 `intentId` 决定；
  同一草稿重复调用必报 `WORKTREE_ALREADY_EXISTS`，不产生影子副本。
- `baseCommit` 可省；缺省取源仓库 `HEAD^{commit}`（不可解析 →
  `WORKTREE_INVALID_REPOSITORY`），worktree 以 detached HEAD 指向该提交。
  传入值必须是 40 位 hex，用白名单内
  `git rev-parse --verify <sha>^{commit}` 校验：命令须成功、输出须为 40 位
  hex 且（大小写不敏感）等于传入值，否则 `WORKTREE_REQUEST_INVALID`；
  这排除了缩写前缀歧义与非 commit 对象（tree/blob）。
- `result`：`{ contract, worktreePath, baseCommit, draft: { fileName, sha256,
  provenance }, candidate: { relativePath, sha256, bytes }, diff: { text,
  relativePath, sha256, stats: { added, removed, hunks } }, createdAt }`。
  `createdAt` 由注入的 `now()` 决定，不参与任何摘要。
- `diff.text` 是可直接贴进评审的 unified diff：
  `diff --git a/... b/...`、`new file mode 100644`、`--- /dev/null`、
  `+++ b/...`、`@@ -0,0 +1,N @@` 与逐行 `+` 前缀；多 hunk 按上下文 3 行分组。
- `createWorktreeHandler({ service })` 返回 `(req,res)=>Promise<boolean>`：
  路径不匹配返回 `false`（集成者在 `/api/` 会话闸门后挂载）；处理了返回
  `true`。`POST /api/worktree/candidates` `{draftPath}` 创建；
  `POST /api/worktree/cleanup` `{worktreePath}` 安全清理；
  `GET /api/worktree/contract` 契约描述。响应只回文件名/摘要/相对路径，
  不回绝对路径；错误码结构化、意外错误脱敏为 `WORKTREE_INTERNAL_ERROR`。

## 3. 错误码

| 场景 | 错误码 |
|---|---|
| 参数缺失/非绝对路径/契约不符（含 `draftPath`/`worktreePath` 缺失或相对路径、`baseCommit` 非 40 位 hex 或不在仓库中/不是 commit） | `WORKTREE_REQUEST_INVALID` |
| 非 Git 仓库 / bare / 无法解析 HEAD | `WORKTREE_INVALID_REPOSITORY` |
| 源工作树有已跟踪或未跟踪改动 | `WORKTREE_DIRTY_REPOSITORY` |
| 草稿/工作树目标越过授权根（含 symlink） | `WORKTREE_PATH_ESCAPE` |
| 目标目录/文件/已注册 worktree 已存在 | `WORKTREE_ALREADY_EXISTS` |
| 目标候选文件在基线提交中已存在 | `WORKTREE_TARGET_EXISTS` |
| 草稿文件名/守卫/溯源不合法 | `WORKTREE_DRAFT_INVALID` |
| 清理目标未被本服务登记为 worktree | `WORKTREE_NOT_MANAGED` |
| 行数/体积超出 diff 上限 | `WORKTREE_DIFF_TOO_LARGE` |
| 试图走提交/推送路径 | `WORKTREE_COMMIT_FORBIDDEN` |
| 未预期内部错误（handler 脱敏） | `WORKTREE_INTERNAL_ERROR` |

## 4. 失败与清理状态机

```
校验参数/仓库/洁净度/路径边界/草稿
  └─ 任一失败 ──▶ 结构化错误（未创建任何 worktree，源树零写入）
创建 worktree（detach at baseCommit）
  ├─ git 拒绝 ──▶ 结构化错误（无目录残留则需回滚注册）
  └─ 成功 ──▶ 写候选（wx）──▶ 生成 diff ──▶ 写 diff（wx）
       任一失败 ──▶ 仅清理本次创建的 worktree ──▶ 抛出原错误
成功 ──▶ 返回 result；不提交、不暂存、不推送
```

清理的安全条件（同时满足，按校验顺序）——任一不满足 → `WORKTREE_NOT_MANAGED`，
不删除任何东西，也不把 `EISDIR`/`TypeError` 等原生错误抛给调用方：

1. **纯路径校验**（不 spawn git、不读目标 `.git`）：`worktreePath` 为绝对路径；
   词法路径、父目录 realpath 与目标自身 realpath 都在 `worktreeRoot` 内且
   不等于 `worktreeRoot`（目标本身是 symlink 直接拒绝）；目标不等于
   `repoRoot`、不在 `repoRoot` 内、也不是 `repoRoot` 的祖先（即 `repoRoot`
   不位于目标内）；
2. **注册校验**：`git worktree list --porcelain` 含该路径（词法或 realpath 比对）；
3. **`.git` 校验**：目标下的 `.git` 必须是普通文件（目录、符号链接或读取失败
   一律拒绝）；内容 `gitdir:` 解析并 realpath 后必须落在**本仓库**
   `.git/worktrees/` 条目内（不能指向别的仓库或仓库 `.git` 本身）。

只有 `create()` 自身失败路径会清理「本次刚创建且通过上述校验」的 worktree；
未知目录、用户目录与超出授权根的目标永不删除。

## 5. 测试与注入负控

- `tests/ats406-worktree.test.mjs`（UT）：确定性命名与 diff、 pristine 创建、
  已存在/脏树/非仓库/越界（含 symlink）/已存在基线文件拒绝、清理安全边界；
  参数校验（相对/缺失路径、`baseCommit` 非 40hex/不存在/tree 对象 → 结构化
  `WORKTREE_REQUEST_INVALID`，不抛 `TypeError`）；清理边界（仓库根、授权根、
  越界目录、未注册目录、`repoRoot` 祖先、`.git` 为目录、`.git` 指向非本仓库
  → `WORKTREE_NOT_MANAGED` 且不删任何东西）。
- `tests/ats406-worktree-it.test.mjs`（IT）：planner→generator→writeDraft→
  worktree→diff 全链（fetch 计数 0）；源树逐文件摘要不变；handler 真实 HTTP
  （`freePort()` + `ATS_DATA_DIR` 隔离，端口写「默认端口（ATS_PORT）」，无字面量）；
  仓库 HEAD 前后一致、无 commit 产生；handler 参数校验（相对/缺失/非法 body
  → 400 结构化错误、不回显绝对路径，仓库根/授权根清理被拒且原样保留）。
- `tests/ats406-mutation.test.mjs`：临时副本注入缺陷，每项核心断言红/绿成对：
  M1 候选根包含关系失效、M2 脏树闸失效、M3 非仓库/失败闸失效、
  M4 `COPYFILE_EXCL` 改成覆盖已有代码、M5 失败时不清理、M6 diff 正文丢行、
  M7 提交拒绝被去掉、M8 静态守护注入 `git commit`（`--inject` 必须 DEFECT）、
  M9 已存在目标闸失效、M10 请求绝对路径闸失效（相对 `draftPath` 被接受）、
  M11 清理参数闸失效（缺失 `worktreePath` 抛原生 `TypeError`）、
  M12 `.git` 普通文件闸失效（`.git` 为目录抛原生 `EISDIR`）、
  M13 授权根包含闸失效（根外已注册 worktree 被删）、
  M14 `.git` 链接归属闸失效（指向仓库 `.git` 仍被删）、
  M15 静态守护白名单收紧（副本注入 `git cat-file` 必须 DEFECT）。
- `tools/ats406-probes/probe-worktree.mjs`：只读探针，实测 git 版本、
  detach 创建/注册/清理、脏树可见性、`wx` 语义；不写仓库树。
- `tools/ats406-probes/no-auto-commit.mjs`：静态守护，正控 OK / `--inject` 负控 DEFECT。

## 6. 验收与状态口径

全部定向测试、探针与负控实测通过 → WBS 更新器写 `已完成` / `1` / `0`；
任一验收项被环境阻断 → 写 `待审核` / `1` / 剩余 `0`，并在 T 列写明未验证项与
复现步骤。数字只从已提交证据日志读取；缺日志即拒写。

## 7. 明确不做（诚实边界）

- 不审批、不落地、不执行草稿（ATS-408 属后续链）；生成的 diff 只是供人读的评审材料。
- 不 `git add` / `commit` / `push` / `tag`；不自动 `git worktree prune`，不删用户目录。
- 不修改已有测试/源码，不挂 Bridge 路由（handler 导出即交付面）。
- worktree 创建依赖本机 `git`（实测版本记入证据）；跨机器文件系统语义（UNC、
  junction）未逐一验证，symlink 逃逸只在本机实测。
- 本设计不含校验和日志（`00-` 编号留给集成者）；端口一律写「默认端口（ATS_PORT）」。
