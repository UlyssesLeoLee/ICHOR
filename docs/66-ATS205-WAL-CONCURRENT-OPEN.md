# ATS-205 加固：并发打开时的 WAL 切换竞态

- 基线：`38bf695`（W4 接线与 ADR 重定位后）
- 发现：`UT-SQL-031` 在 W4 收口全量中稳定失败（本机两次单独复跑亦失败）。6 个子进程同时打开同一个新数据库时，2 个在 `openDatabase()` 的 `PRAGMA journal_mode = WAL` 处得到 `attempt to write a readonly database`。
- 证据：`docs/evidence/WAL-CONCURRENT/`（修复前堆栈 + 修复后复跑 + 负控）。

## 1. 根因

`openDatabase()` 在**每次**打开时都无条件写 `PRAGMA journal_mode = WAL`。多个进程同时抢首次 WAL 切换的排他锁时，SQLite 在 Windows 上可能返回 `SQLITE_READONLY`（而不是 `BUSY`），即使文件本身可写。`busy_timeout` 已设也不能覆盖这一类返回。

这不是迁移事务的缺陷：迁移本身已在 `BEGIN IMMEDIATE` 内重读版本，`UT-SQL-031` 的断言意图（同一非幂等步骤不能被应用两次）仍然有效。失败发生在迁移之前的 pragma 阶段。

## 2. 契约

> 实施中补充：把父进程先打开一次数据库后，竞态还会出现在 `withTransaction()` 的 `BEGIN IMMEDIATE`（SQLite 同样把锁竞争报成 `readonly database`）。因此同样的有界重试也适用于事务开始；事务体、版本重读与提交/回滚语义不变。


新增内部函数 `ensureWalMode(db)`：

1. 先照旧执行 `PRAGMA journal_mode = WAL`；成功即返回。
2. 仅当该语句抛错时，读一次 `PRAGMA journal_mode`（只读查询）：
   - 结果已是 `wal` → 说明另一个并发进程刚完成切换，视为成功，继续打开；
   - 结果不是 `wal` → 原样抛出原错误，绝不把真正的只读数据库或非 WAL 文件系统刷绿。
3. 不改变 `busy_timeout` / `synchronous` / `foreign_keys` / 迁移事务的任何语义。

## 3. 验收

- `UT-SQL-031`：6 并发 migrator 全部 `OK`，断言 `failures.length === 0` 保持原样。
- `sqlite.test.mjs` 全文件绿（52/52）。
- 负控：把 `ensureWalMode()` 的回退分支删掉后，`UT-SQL-031` 等价探针必须重新变红（红/绿成对），证明承重的是回退分支而不是测试放宽。
- 不修改 `docs/WBS.xlsx` 的任务状态；本修复属收口热修，另由评审决定是否开新票。

## 4. 诚实边界

- 只在 Windows + Node `node:sqlite` 实测；macOS/Linux 文件锁语义未实测。
- 真正的只读数据库（非 WAL、无写权限）仍按原错误拒绝，不会被本回退放行。
- 不改 `journal_mode` 的默认策略；数据库仍以 WAL 为默认日志模式。
