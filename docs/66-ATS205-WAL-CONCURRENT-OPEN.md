# ATS-205 加固：并发打开时的 WAL 切换 / 事务开始竞态

- 基线：`38bf695`（W4 接线与 ADR 重定位后）
- 发现：`UT-SQL-031` 在 W4 收口全量中稳定失败（本机两次单独复跑亦失败）。多个子进程同时打开同一个数据库时，失败发生在 `openDatabase()` 的 `PRAGMA journal_mode = WAL` 或迁移事务的 `BEGIN IMMEDIATE` 上，报 `attempt to write a readonly database`。
- 证据：`docs/evidence/WAL-CONCURRENT/`（修复前堆栈 + 修复后复跑 + 负控）。
- 评审修订（2026-12-20）：补齐事务开始重试、错误分类与快速失败、内部函数签名、真实并发负控；以下为实现契约的最终口径。

## 1. 根因

1. `openDatabase()` 每次打开都写 `PRAGMA journal_mode = WAL`。多个进程同时抢首次 WAL 切换的排他锁时，SQLite 在 Windows 上可能返回 `SQLITE_READONLY`（而不是 `BUSY`），即使文件本身可写。`busy_timeout` 已设也不能覆盖这一类返回。
2. 父进程先打开一次数据库后，多个子进程并发迁移时，`withTransaction()` 的 `BEGIN IMMEDIATE` 在同样的锁竞争下也会返回 `attempt to write a readonly database`。
3. Windows 上命中该 READONLY 竞态的**同一个连接句柄会被污染**：之后即使锁已释放，在同一句柄上重写仍返回 READONLY。恢复必须换新连接：`openDatabase()` 关闭旧句柄后新开句柄；`withTransaction()` 对同一个 `DatabaseSync` 对象执行 `close()` + `open()` 并恢复连接 pragma。

这不是迁移事务的缺陷：迁移本身仍在 `BEGIN IMMEDIATE` 内重读版本，`UT-SQL-031` 的断言意图（同一非幂等步骤不能被应用两次）仍然有效。

## 2. 契约

### 2.1 WAL 切换：内部函数 `ensureWalMode(db, file)`（不导出）

1. 先照旧执行 `PRAGMA journal_mode = WAL`；成功即返回。
2. 仅当该语句抛错时分类：
   - 非 `readonly` 类错误：原样抛出，不探测、不重试、不吞掉。
   - `readonly` 类错误：用**另一个新句柄**只读查询 `PRAGMA journal_mode`：
     - 读到 `wal` 且数据库文件可写（`fs.accessSync(file, W_OK)` 成功）→ 判为并发竞态中另一进程已完成切换；**当前句柄在 Windows 上已被污染**，因此**不标记**该错误并原样抛出，交由 2.2 的外层句柄级重试换新句柄重试；
     - 读到具体非 `wal` 模式（如 `delete`）或文件不可写 → 判为确认非 WAL / 真只读，把**原错误对象**在模块内标记为不可重试（`WeakSet`，不改 `message`、不替换对象）后原样抛出；
     - 探测句柄读不到模式（空）但文件可写 → 未确认，原样抛出原错误（不标记），交由 2.2 的外层句柄级短重试处理。
3. 不改变 `busy_timeout` / `synchronous` / `foreign_keys` / 迁移事务的任何语义。

### 2.2 打开阶段的重试边界：`openDatabase()`

- 外层 `for` 只包裹「新建句柄 → 设置 `busy_timeout` → `ensureWalMode()`」这一段；只对 `readonly` 类且未被标记为不可重试的错误重试。
- 重试时先关闭当前（可能已污染的）句柄，等待 10ms 后再新开一个句柄。非 `readonly` 错误立即抛出；未确认的 `readonly` 在预算耗尽后抛出原错误。
- 预算由该次打开的 `busyTimeoutMs` 推导：最多 `floor(busyTimeoutMs / 10)` 次重试。默认 `busyTimeoutMs = 5000` → 最多 500 次、每次 10ms（约 5s）；`busyTimeoutMs = 0` → 0 次（不重试）。已确认非 WAL / 真只读的错误不进入重试，**立即抛出原错误对象与 message**。
- WAL 切换成功后，`PRAGMA synchronous = NORMAL`、`PRAGMA foreign_keys = ON` 与迁移阶段不再包在整次打开重试里；其中的事务开始竞态由 2.3 处理。

### 2.3 事务开始：`withTransaction(db, fn)`

- `BEGIN IMMEDIATE` 在有界重试中执行；只接受 `readonly` 类且未被标记为不可重试的错误，非 `readonly` 原样抛出。
- 重试前若可取到文件路径（`db.location()`，且非 `:memory:`）：用独立句柄探测 `PRAGMA journal_mode`；确认非 `wal` 或文件不可写 → 把原错误标记为不可重试并立即抛出原错误。
- 否则等待 10ms，对**同一个 `DatabaseSync` 对象**执行 `close()` + `open()` 重新建立干净连接，并按打开时快照恢复 `busy_timeout` / `synchronous` / `foreign_keys`（`openDatabase()` 打开的句柄保存配置快照；外部句柄首次进入时快照当前 pragma），随后重试 `BEGIN IMMEDIATE`。无法安全重开（`:memory:`、无快照且快照失败、运行时无 `open()`/`location()`）时不重开，原样抛出当前错误。
- 重试预算同 2.2，按该连接快照的 `busy_timeout` 推导（默认最多 500 次 × 10ms ≈ 5s）。
- 只有 `BEGIN IMMEDIATE` 在事务体开始前重试；事务体、版本重读、`COMMIT` / `ROLLBACK` 语义不变，事务体绝不重放。

### 2.4 不变项

- 不吞掉非 `readonly` 错误；不把真只读/非 WAL 刷绿。
- 错误对象与 `message` 原样保留；不修改 `busy_timeout` / `synchronous` / `foreign_keys` 的既有取值语义；数据库仍以 WAL 为默认日志模式。

## 3. 验收

- `UT-SQL-031`：6 并发 migrator 全部 `OK`，断言 `failures.length === 0` 保持原样。
- `sqlite.test.mjs` 全文件绿（新增只读快速失败用例后 53/53），连续三次复跑通过。
- 负控 `tools/wal-probes/negative-control.mjs`：在 `os.tmpdir()` 建临时目录与临时 DB，复制 `server/sqlite/`，并发启动 6/10 个子进程执行 `openDatabase()` + `withTransaction()`/迁移；干净副本必须全绿，至少两个变异副本必须红：
  - (a) 删掉 `ensureWalMode()` 的确认回退分支 → 并发打开变红；
  - (b) 删掉 `withTransaction()` 的 `BEGIN IMMEDIATE` 竞态重试 → 事务开始变红。
  Windows 上纯 OS 级竞态触发具有概率性，为使红/绿确定化，探针在真实并发路径上的 `PRAGMA journal_mode = WAL` 与 `BEGIN IMMEDIATE` 处各一次性注入一条**真实 SQLite `attempt to write a readonly database` 错误消息**（先从真正只读的 SQLite 文件采集，而非伪造句柄或字符串）；注入期间磁盘数据库始终可写且已处于 WAL，因此正确实现必须重试并成功，去掉回退/重试的变异则抛出该原错误变红。临时目录结束必须清理，仓库内不得留任何变异/临时文件。
- 不修改 `docs/WBS.xlsx` 的任务状态；本修复属收口热修，另由评审决定是否开新票。

## 4. 诚实边界

- 只在 Windows + Node v22.23.4 的 `node:sqlite` 实测；macOS/Linux 文件锁语义未实测。
- 真正的只读/无写权限数据库：探测确认非 WAL 或 `fs.accessSync(file, W_OK)` 失败时立即抛原错误，不等待重试预算、不放行。已在 WAL 且无需写入的只读库，打开阶段是否成功取决于 SQLite 自身行为（本修复不新增也不放宽写权限；后续写语句仍按 SQLite 原错误拒绝）。
- `withTransaction()` 的句柄级恢复依赖测试版本 Node 提供的 `DatabaseSync.prototype.location()` / `close()` / `open()`；对 `:memory:` 或无 pragma 快照且无法安全重开的外部句柄，不重开，按原错误抛出，绝不假装成功。
- 重试上界：默认 `busyTimeoutMs = 5000` 时最多 500 次重试、间隔 10ms（约 5s）；`busyTimeoutMs = 0` 时不重试；预算只用于 `readonly` 类竞态错误。
