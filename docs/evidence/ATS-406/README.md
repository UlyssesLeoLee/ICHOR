# ATS-406 evidence｜Worktree 候选与可读差异

本目录是 ATS-406 的实测证据。日志头部写明它描述的 commit 锚点与 node/platform；
测试零依赖（`node --test`，仓库无 node_modules 也能跑）。`00-` 编号留给集成者的
校验和与门禁日志，本泳道不产出。

- 设计锚点：`31aef6f`（`design(ATS-406)`，先于实现提交）
- 实现锚点：`e292e74`（`feat(ATS-406)`，01–05 日志锚点）
- 更新器锚点：`7ab43e8`（WBS 更新器 + MARKERS + 副本自验，06 日志锚点）
- 分支/worktree：`agent/w4/worktree-candidate` / `F:/ICHOR-wt/w4-worktree-candidate`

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

定向套件汇总：`node --test tests/ats406-*` → **27/27 PASS**；本泳道未运行全量
`npm test`（集成者统一跑）。

## 日志

| 文件 | 内容 | 结果 |
|---|---|---|
| `01-probe-worktree.log` | 可行性探针 8 项（git 版本/洁净度/detach 注册/wx 拒覆盖/脏树可见/安全回收/全链源树摘要不变/未知目录拒删），结论见 `PROBE.md` | **8 PASS / 0 FAIL** |
| `02-ut.log` | UT 14 例（确定性创建与 diff、越界含 symlink、已存在、脏树、非仓库/bare、非法草稿、基线同名文件拒覆盖、清理边界、提交拒绝、契约描述） | **14 pass / 0 fail** |
| `03-it.log` | 全链 IT 4 例（planner→generator→worktree→diff 实测 fetch 零调用、源树逐文件摘要与 HEAD 不变；handler 真实 HTTP + `freePort()` + `ATS_DATA_DIR`/`ATS_PORT` 隔离；静态守护正/负控；ATS-405 只读复用） | **4 pass / 0 fail** |
| `04-mutation.log` | 注入缺陷负控 9 组（M1 候选根越界 / M2 脏树 / M3 非仓库 / M4 覆盖保护 / M5 失败清理 / M6 diff 正文 / M7 提交拒绝 / M8 静态守护 `--inject` / M9 已存在目标），每组均红/绿成对 | **9 pass / 0 fail（9/9 变红）** |
| `05-static-guard.log` | 静态守护正控 `RESULT: OK`（exit 0）+ `--inject` 注入 `git commit` 负控 `RESULT: DEFECT`（exit 1） | **正控绿 / 负控红** |
| `06-wbs-copy-verify.log` | WBS 更新器副本自验：两遍逐字节相同、与 ATS-218/ATS-405 更新器任意顺序共存、实测数字入 T 列、总览派生一致、缺日志/负控不红拒写、真实工作簿未动 | **RESULT: OK（8/8）** |

## 这些日志证明了什么

- **候选只写隔离 worktree**：源仓库 `HEAD` 与 `rev-list --count` 前后一致，
  源工作树 `status --porcelain` 为空，逐文件摘要（排除 `.git`）不变；候选与
  diff 都只在刚创建的 `ats406-<intentId>` worktree 里，分别用
  `COPYFILE_EXCL` / `flag:'wx'`。基线里已有同名候选时报
  `WORKTREE_TARGET_EXISTS`，已有字节不变。M4/M9 证明覆盖与已存在闸承重。
- **失败可安全清除**：失败路径只清理本次创建且仍被 `git worktree list`
  注册的目标；未注册/越权目录报 `WORKTREE_NOT_MANAGED` 且原样保留。
  M5 证明清理逻辑承重。
- **结构化拒绝**：路径越界（含 symlink realpath）、worktreeRoot 落在源仓库、
  目标已存在、脏树（已跟踪/未跟踪）、非 Git 仓库与 bare 仓库、草稿无守卫/
  无溯源/文件名不匹配，都抛稳定 `WORKTREE_*` 码；M1/M2/M3 证明这些闸承重。
- **没有自动提交路径**：模块唯一的 git 调用入口是白名单 `runGit()`，
  `commitCandidate()` 恒拒 `WORKTREE_COMMIT_FORBIDDEN`；静态守护正控 OK，
  `--inject` 负控把 `git commit` 注入临时副本后必须 DEFECT（exit 1），
  M7/M8 证明两道闸承重。ATS-210 硬约束延续。
- **可读 diff**：unified diff 含 `diff --git`、`new file mode 100644`、
  `--- /dev/null`、`@@ -0,0 +1,N @@` 与逐行 `+`，写入 worktree 并返回
  sha/hunk 统计；同一草稿+基线可复算。M6 证明正文输出承重。
- **handler 待接线**：`createWorktreeHandler({ service })` 三路由
  （candidates/cleanup/contract）在真实 HTTP 上实测，错误码结构化、响应
  不回绝对路径；本泳道不改 `server/index.mjs`。

## 边界（没有证明什么）

- **未挂 Bridge 路由**：交付面是模块导出 + handler 导出，集成者挂载后的进程
  路由未实测（端口口径：默认端口（ATS_PORT），测试用 `freePort()`，无字面量）。
- 未用真实模型服务/凭据或真实浏览器；planner/generator 走本地确定性路径
  （IT 实测 `fetch` 调用计数 0）。
- **未执行任何真实 git commit/push**——这是设计意图而非环境阻断；产品模块
  没有写操作路径，夹具仓库的 commit 只发生在临时目录。
- Windows junction / UNC 跨机器文件系统语义未逐一验证；symlink 逃逸只在本机实测。
- 未跑全量 `npm test`（集成者统一执行）；本目录不含校验和日志（`00-` 预留）。
