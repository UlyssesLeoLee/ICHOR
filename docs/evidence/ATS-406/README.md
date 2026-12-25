# ATS-406 evidence｜Worktree 候选与可读差异

本目录是 ATS-406 的实测证据。日志头部写明它描述的 commit 锚点与 node/platform；
测试零依赖（`node --test`，仓库无 node_modules 也能跑）。`00-` 编号留给集成者的
校验和与门禁日志，本泳道不产出。

- 设计锚点：`35fb09f`（`design(ATS-406)`，先于实现提交）
- 实现锚点：`ca0e22f`（`fix(ATS-406)`，01–06 日志锚点）
- WBS 更新器基线：`7ab43e8`（`update_wbs_ats406.py` 本泳道未改；06 日志在 `ca0e22f` 重跑）
- 分支/worktree：`agent/w4fix/worktree` / `F:/ICHOR-wt/w4fix-worktree`

## 复现

```bash
node tools/ats406-probes/probe-worktree.mjs
node --test tests/ats406-worktree.test.mjs
node --test tests/ats406-worktree-it.test.mjs
node --test tests/ats406-mutation.test.mjs
node tools/ats406-probes/no-auto-commit.mjs
node tools/ats406-probes/no-auto-commit.mjs --inject   # 负控：必须 DEFECT / exit 1
python tools/ats406-probes/verify_wbs_copy.py          # 只在 docs/WBS.xlsx 副本上自验
```

定向套件汇总：`node --test tests/ats406-*` → **36/36 PASS**（UT 16 + IT 5 +
负控 15）；`tests/w4-integration-routes.test.mjs` 只读回归 **7/7 PASS**。
本泳道未运行全量 `npm test`（集成者统一跑）。

## 日志

| 文件 | 内容 | 结果 |
|---|---|---|
| `01-probe-worktree.log` | 可行性探针 8 项（git 版本/洁净度/detach 注册/wx 拒覆盖/脏树可见/安全回收/全链源树摘要不变/未知目录拒删），结论见 `PROBE.md` | **8 PASS / 0 FAIL** |
| `02-ut.log` | UT 16 例（确定性创建与 diff、越界含 symlink、已存在、脏树、非仓库/bare、非法草稿、基线同名文件拒覆盖、清理边界；参数绝对路径/对象校验与 baseCommit 非 40hex/不存在/tree 对象拒绝；清理目标=仓库根/授权根/越界/未注册/祖先/`.git` 为目录/`.git` 指向非本仓库） | **16 pass / 0 fail** |
| `03-it.log` | 全链 IT 5 例（planner→generator→worktree→diff 实测 fetch 零调用、源树逐文件摘要与 HEAD 不变；handler 真实 HTTP + `freePort()` + `ATS_DATA_DIR`/`ATS_PORT` 隔离；静态守护正/负控；ATS-405 只读复用；handler 非法参数结构化 400 且不泄露路径、仓库根/授权根清理被拒且原样保留） | **5 pass / 0 fail** |
| `04-mutation.log` | 注入缺陷负控 15 组（M1 候选根越界 / M2 脏树 / M3 非仓库 / M4 覆盖保护 / M5 失败清理 / M6 diff 正文 / M7 提交拒绝 / M8 静态守护 `--inject` / M9 已存在目标；新增 M10 相对 `draftPath` 被接受 / M11 缺失 `worktreePath` 抛原生 TypeError / M12 `.git` 为目录抛原生 EISDIR / M13 授权根外已注册 worktree 被删 / M14 `.git` 指向仓库 `.git` 被删 / M15 静态守护白名单拒绝 cat-file/diff/log/show），每组均红/绿成对 | **15 pass / 0 fail（15/15 变红）** |
| `05-static-guard.log` | 静态守护正控 `RESULT: OK`（exit 0）+ `--inject` 注入 `git commit` 负控 `RESULT: DEFECT`（exit 1） | **正控绿 / 负控红** |
| `06-wbs-copy-verify.log` | WBS 更新器副本自验：两遍逐字节相同、与 ATS-218/ATS-405 更新器任意顺序共存、实测数字入 T 列、总览派生一致、缺日志/负控不红拒写、真实工作簿未动（本 worktree 真实 WBS 摘要 `3065f7b3eb38973d`；openpyxl 走单路径 `PYTHONPATH` shim） | **RESULT: OK（8/8）** |

## 这些日志证明了什么

- **候选只写隔离 worktree**：源仓库 `HEAD` 与 `rev-list --count` 前后一致，
  源工作树 `status --porcelain` 为空，逐文件摘要（排除 `.git`）不变；候选与
  diff 都只在刚创建的 `ats406-<intentId>` worktree 里，分别用
  `COPYFILE_EXCL` / `flag:'wx'`。基线里已有同名候选时报
  `WORKTREE_TARGET_EXISTS`，已有字节不变。M4/M9 证明覆盖与已存在闸承重。
- **失败可安全清除**：失败路径只清理本次创建且仍被 `git worktree list`
  注册的目标；清理按「纯路径边界（严格在授权根内且不等于根、不等于/不位于
  源仓库内、不是源仓库祖先）→ Git 注册 → `.git` 是普通文件且指向本仓库
  `.git/worktrees/`」顺序校验，未注册/越权/仓库根/授权根/祖先/`.git` 目录/
  外链目录报 `WORKTREE_NOT_MANAGED` 且原样保留、不抛原生 EISDIR/TypeError。
  M5/M11/M12/M13/M14 证明清理与边界闸承重，M13/M14 的变异会真实删除目标。
- **结构化拒绝**：路径越界（含 symlink realpath）、worktreeRoot 落在源仓库、
  目标已存在、脏树（已跟踪/未跟踪）、非 Git 仓库与 bare 仓库、草稿无守卫/
  无溯源/文件名不匹配，都抛稳定 `WORKTREE_*` 码；相对/缺失路径与非对象请求、
  `baseCommit` 非 40hex/不存在/tree 对象在触碰文件系统/子进程前或校验点抛
  `WORKTREE_REQUEST_INVALID`；M1/M2/M3/M10/M11 证明这些闸承重。
- **baseCommit 白名单校验**：只用 `git rev-parse --verify <sha>^{commit}`，
  要求输出为 40 位 hex 且等于传入 SHA，拒绝前缀歧义与非 commit 对象；不存在
  与非法格式均结构化拒绝。
- **没有自动提交路径**：模块唯一的 git 调用入口是白名单 `runGit()`，白名单
  只有 `rev-parse` / `status` / `worktree list|add|remove`（已删 `cat-file`，
  守护不再放行 `diff/log/show`）；`commitCandidate()` 恒拒
  `WORKTREE_COMMIT_FORBIDDEN`；静态守护正控 OK，`--inject` 负控把 `git commit`
  注入临时副本后必须 DEFECT（exit 1），M7/M8/M15 证明这两道闸（含 `cat-file`
  等白名单外子命令）承重。ATS-210 硬约束延续。
- **可读 diff**：unified diff 含 `diff --git`、`new file mode 100644`、
  `--- /dev/null`、`@@ -0,0 +1,N @@` 与逐行 `+`，写入 worktree 并返回
  sha/hunk 统计；同一草稿+基线可复算。M6 证明正文输出承重。
- **handler 待接线**：`createWorktreeHandler({ service })` 三路由
  （candidates/cleanup/contract）在真实 HTTP 上实测，错误码结构化、响应
  不回绝对路径（含非法/相对参数与清理仓库根拒绝的 400 响应）；本泳道不改
  `server/index.mjs`；集成者接线回归 `tests/w4-integration-routes.test.mjs`
  只读跑 7/7。

## 边界（没有证明什么）

- **未挂 Bridge 路由**：交付面是模块导出 + handler 导出，集成者挂载后的进程
  路由未实测（端口口径：默认端口（ATS_PORT），测试用 `freePort()`，无字面量）。
- 未用真实模型服务/凭据或真实浏览器；planner/generator 走本地确定性路径
  （IT 实测 `fetch` 调用计数 0）。
- **未执行任何真实 git commit/push**——这是设计意图而非环境阻断；产品模块
  没有写操作路径，夹具仓库的 commit 只发生在临时目录。
- Windows junction / UNC 跨机器文件系统语义未逐一验证；symlink 逃逸只在本机实测。
- 未跑全量 `npm test`（集成者统一执行）；本目录不含校验和日志（`00-` 预留）。
- 06 的 WBS 副本自验依赖外部 `openpyxl`（本机通过单路径 `PYTHONPATH` shim
  指向 `/tmp/ats-py` 的 Windows 路径，未写入仓库）；真实 `docs/WBS.xlsx` 未改。
- 清理目标为 symlink 的拒绝分支已实现但本轮未单独构造 symlink 清理夹具；
  现有 symlink 用例只覆盖草稿越界（UT-13）。
