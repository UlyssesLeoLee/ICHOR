# ATS-205 WAL 并发打开竞态证据

- 基线：`55e9d4f` 前；设计 `docs/66-ATS205-WAL-CONCURRENT-OPEN.md`。
- 环境：node v22.23.4 / win32。

## 日志

| 文件 | 内容 | 结果 |
|---|---|---|
| `01-before-fix.log` | `node --test --test-name-pattern=UT-SQL-031 tests/sqlite.test.mjs` 修复前 | 1 失败：2/6 子进程在 WAL 切换/BEGIN IMMEDIATE 处得到 `attempt to write a readonly database` |
| `02-after-fix.log` | `node --test tests/sqlite.test.mjs` 修复后 | 52/52 通过；连续三次复跑均 52/52 |
| `03-negative-control.log` | `node tools/wal-probes/negative-control.mjs` | 删掉回退分支的变异红、原模块绿、非 WAL 文件仍拒绝 |

## 结论

- 修复只接受一种良性错误：写 `PRAGMA journal_mode = WAL` 得到 READONLY，且用**另一个句柄**读到当前模式已是 `wal`。真只读数据库或非 WAL 文件仍抛原错误。
- 竞态会让第一次打开用的句柄处于不可用状态，因此重试的是**整个 `openDatabase()`**（新句柄），不是在同一句柄上重复语句。所有重试仅在 READONLY 错误上发生，有界 5 秒；`UT-SQL-049` 的锁注入（非 READONLY）仍立即失败，未刷绿。
- 迁移事务语义未改：版本仍在 `BEGIN IMMEDIATE` 内重读，步骤仍在同一事务内写版本。
