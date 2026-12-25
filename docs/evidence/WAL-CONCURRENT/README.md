# ATS-205 WAL 并发打开竞态证据

- 基线：`55e9d4f` 前；最终修复锚点 `af9676f`；设计 `docs/66-ATS205-WAL-CONCURRENT-OPEN.md`。
- 环境：node v22.23.4 / win32 (MINGW64_NT-10.0-26300)；日志头含 commit 锚点、node、platform 与命令。

## 日志

| 文件 | 内容 | 结果 |
|---|---|---|
| `01-before-fix.log` | `node --test --test-name-pattern=UT-SQL-031 tests/sqlite.test.mjs` 修复前（历史日志） | 1 失败：2/6 子进程在 WAL 切换/BEGIN IMMEDIATE 处得到 `attempt to write a readonly database` |
| `02-after-fix.log` | `node --test tests/sqlite.test.mjs` 评审修订后连续三次 | 53/53 × 3 通过（含新增真只读快速失败 `UT-SQL-006`） |
| `03-negative-control.log` | `node tools/wal-probes/negative-control.mjs` | `RESULT: OK`：干净副本 open-fault 6/6、tx-fault 10/10 全绿；变异 a/b 分别 6/6 与 10/10 变红；真只读非 WAL 库 2ms 拒绝 |

## 结论

- WAL 切换 (`ensureWalMode(db, file)`，模块内部不导出)：仅在写 `PRAGMA journal_mode = WAL` 抛 `readonly` 类错误时，用**另一个句柄**探测模式；读到 `wal` 且文件可写时判定为并发竞态，不污染状态地原样抛出原错误，由 `openDatabase()` 以**新句柄**在预算内重试；读到非 WAL 或文件不可写时把原错误标记为不可重试并立即抛出，真只读与无写权限不会等待 5 秒预算。
- 事务开始 (`withTransaction` → `beginImmediate`)：`BEGIN IMMEDIATE` 同样在 `busyTimeoutMs` 推导的预算内有界重试；Windows 上被污染的 `DatabaseSync` 对象通过 `close()` + `open()` 重开并恢复 `busy_timeout`/`synchronous`/`foreign_keys` 快照；事务体绝不重放，非 READONLY 错误立即抛出。
- 负控确定性：Windows 上纯 OS 级锁竞争触发有概率性，因此探针在真实并发子进程的 `PRAGMA journal_mode = WAL` 与 `BEGIN IMMEDIATE` 处一次性注入从真正只读 SQLite 文件采集的**真实** `attempt to write a readonly database` 消息（不伪造句柄）；干净副本重试后全绿，删掉回退分支/删掉事务重试的两个变异副本分别变红。所有副本位于 `os.tmpdir()`，仓库内不留临时/变异文件。

## 诚实边界

- 只在 Windows + Node v22.23.4 的 `node:sqlite` 实测；macOS/Linux 文件锁语义未实测。
- `withTransaction()` 句柄级恢复依赖 `DatabaseSync.prototype.location()` / `close()` / `open()`；对 `:memory:` 或无 pragma 快照且无法安全重开的外部句柄不重开，按原错误抛出。
- 已在 WAL 且无需写入的只读库，打开阶段是否成功取决于 SQLite 自身行为；本修复不新增也不放宽写权限，后续写语句仍按 SQLite 原错误拒绝。
- 重试预算默认 500 次 × 10ms（约 5s），`busyTimeoutMs = 0` 时不重试；仅作用于 READONLY 类竞态错误，`UT-SQL-049` 的锁注入（非 READONLY）仍立即失败。
