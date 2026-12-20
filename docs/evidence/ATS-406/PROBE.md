# ATS-406 Worktree 候选可行性探针（W4 泳道 B）

- 分支：`agent/w4/worktree-candidate`｜设计锚点：`31aef6f`｜实现锚点：`e292e74`
- 脚本：`tools/ats406-probes/probe-worktree.mjs`（只读被探针源码；不写仓库树；
  全部 git 写操作只发生在 OS 临时目录的新建夹具仓库）
- 日志：`01-probe-worktree.log`（头部带 commit/node/platform）
- 口径：探针先行放行；探针不通过则不实施、状态不翻转。

## 结论

**通过：8/8 判定 PASS，0 FAIL。`git worktree add --detach` + 独占候选写入 +
可读 diff 在本机路径可行，放行实施。**

| # | 判定面 | 结果 |
|---|---|---|
| P1 | 本机 git 可用并报告版本（`git --version`） | PASS |
| P2 | 临时夹具仓库 commit 后 `status --porcelain` 为空 | PASS |
| P3 | `worktree add --detach` 创建且在 `worktree list` 中注册，源树保持 clean | PASS |
| P4 | `COPYFILE_EXCL` 遇已存在文件报 EEXIST，原字节不变 | PASS |
| P5 | 未跟踪文件使 `status --porcelain` 变脏（脏树闸可据此实现） | PASS |
| P6 | `worktree remove -f -f -- <path>` 可回收刚创建的 worktree | PASS |
| P7 | 本模块全链创建候选+diff，源工作树逐文件摘要不变，HEAD 不变 | PASS |
| P8 | 未注册目录被 `WORKTREE_NOT_MANAGED` 拒绝且目录保留 | PASS |

## 对实施的约束（由探针得出）

- 候选文件名 `<intentId>.spec.mjs.draft` 直接沿用 ATS-405 白名单；写入用
  `COPYFILE_EXCL`，diff 文件用 `flag:'wx'`；目标存在即拒，不另名。
- 清理必须通过 `git worktree list --porcelain` 验证注册关系；Windows 上 `.git`
  链接写的是 `/`，比对分隔符前先做 `\\ → /` 归一化（首次探针实测暴露并修正）。
- worktree 根必须在源仓库之外；`realpath` 比对覆盖符号链接逃逸。
- Git 自身会在 `.git/worktrees/` 写管理元数据，源树文件摘要断言显式排除 `.git`。

## 边界（没有证明什么）

- 未用真实 Bridge、浏览器或外部模型服务（planner/generator 走本地确定性路径）。
- 夹具用 `git init/add/commit` 建仓库，仅在 OS 临时目录；产品模块没有 git 写命令。
- 跨机器文件系统语义（UNC、junction）未逐一验证。
