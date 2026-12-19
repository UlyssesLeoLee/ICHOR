# 45 — ATS-105 Sidecar 生命周期：设计（W3 波次1 泳道A）

- 任务：ATS-105（P0，5 人日，验证 IT/ST）——Sidecar 管理器与日志。
- 验收（WBS 原文）：重复启动、占端口、异常退出均给出诊断；主窗口退出后子进程回收。
- 探针依据：`docs/evidence/ATS-105/PROBE.md`（锚点 `49c96a0`）。本设计针对探针证实的四个缺陷面。
- 端口纪律：本文与全部新代码/文档不出现端口字面量，一律写「默认端口（ATS_PORT）」；实测端口由 `freePort()` 动态取得。

## 1. 缺陷面（探针已证实）

| # | 缺陷 | 探针证据 |
|---|---|---|
| D1 | `src-tauri/src/lib.rs` 的 `.spawn().ok()` 把缺 node 的 `Err` 吞成 `None`，用户无任何可见报错 | PROBE.md A/B |
| D2 | 子进程 stdout/stderr 接 `Stdio::null()`，Bridge 的报错（含端口冲突裸栈）不可见 | PROBE.md A/C |
| D3 | 端口被占时 Bridge 以 `EADDRINUSE` 未捕获裸栈退出码 1，无结构化诊断与恢复指引 | PROBE.md C |
| D4 | Windows 经 `std::process::exit` 退出不跑析构；`RunEvent::Exit` 的 kill+wait 只杀 node 本体，不杀其子孙；桌面壳被强杀时 Exit 事件也不发生，子进程成为孤儿 | PROBE.md E（运行时未验证） |

重复启动（`BRIDGE_ALREADY_RUNNING`）与陈旧锁接管行为已由 `server/core.mjs` 的 `acquireBridgeLock` 正确实现（PROBE.md D/D+），本任务**保留并回归**，不重写锁。

## 2. 交付物与文件面

| 文件 | 角色 |
|---|---|
| `src-tauri/src/lib.rs` | 显式 spawn 错误处理 + 日志文件 stdio + 进程树 kill + Job Object 兜底 |
| `src-tauri/src/job.rs`（新） | Windows Job Object（KILL_ON_JOB_CLOSE），纯 std + kernel32 FFI，零新依赖 |
| `server/sidecar.mjs`（新） | Node 侧 Sidecar 管理器：结构化诊断、日志、进程树回收、父死看门狗 |
| `src-tauri/tests/bridge_lifecycle.rs` | 与新 stop() 同构的 Rust 进程测试（可 `rustc --test` 独立编译，不依赖 tauri crate） |
| `tests/ats105-*.test.mjs`（新） | UT + IT + 退出回收 harness + 变异负控 |
| `tools/ats105-probes/**`（扩展） | ST 脚本、Rust 强杀 harness、WBS 副本自验；既有 `probe-sidecar.mjs` 不破坏 |
| `tools/update_wbs_ats105.py`（新） | WBS 行外科更新器（仿 ats218，stdlib-only） |
| `docs/evidence/ATS-105/`（追加） | 证据日志 + README（PROBE.md 保留不动） |

**不改** `server/index.mjs`（泳道B独占）：`sidecar.mjs` 导出可接线的函数/类，集成者合并后接线。

## 3. Rust 桌面壳（D1/D2/D4）

### 3.1 显式错误处理（D1）
`.spawn().ok()` 改为 `match`：
- `Err` 时生成结构化诊断文本（错误类别、`ENOENT` 时点名「找不到 node 可执行文件」、恢复指引「安装 Node.js >= 22 并加入 PATH」、日志路径）；
- 三处可见：① Windows 原生 `MessageBoxW`（user32 FFI，零依赖，`MB_ICONERROR`）；② `eprintln!`；③ 追加到日志文件。诊断存入托管状态，`local_bridge_status` 命令原样返回给前端；
- 壳继续可用（无 Bridge 降级），不再静默。

### 3.2 日志（D2）
stdout/stderr 改接 `Stdio::from(File)`（append），日志落 `<数据目录>/bridge-sidecar.log`；数据目录取 `ATS_DATA_DIR`，缺省与 `server/core.mjs` 的 `dataDir()` 一致（`~/.ai-test-studio`）。同时删除 lib.rs 中硬编码的 `ATS_PORT` 字面量：端口由环境继承，缺省由 Bridge 自身决定（默认端口（ATS_PORT））。

### 3.3 退出回收（D4）
三层：
1. `RunEvent::Exit` → `BridgeProcess::stop()`：Windows 先 `taskkill /PID <pid> /T /F`（进程树），失败/缺失回退 `child.kill()`；随后 `child.wait()` 收尸。`Drop` 兜底不变。
2. **Job Object 兜底（新）**：spawn 成功后把子进程放入 `KILL_ON_JOB_CLOSE` 的 Job（`job.rs`）。句柄由壳进程持有：正常退出（含 `std::process::exit` 不跑析构）与被强杀（`taskkill /F`）时 OS 都会关闭句柄 → 整棵子进程树被 OS 回收。这是强杀路径的唯一可靠机制，不依赖任何用户态代码还活着。
3. Job 创建/加入失败不致命：记诊断日志，退回第 1 层。

`job.rs` 只用 std + `#[link(name="kernel32")]` FFI（`CreateJobObjectW`/`SetInformationJobObject`/`AssignProcessToJobObject`/`CloseHandle`），`#[repr(C)]` 结构体与 Win32 `JOBOBJECT_EXTENDED_LIMIT_INFORMATION` 布局一致。**可独立验证**：`rustc --test src-tauri/tests/bridge_lifecycle.rs`（`#[path]` 引入 job.rs，不依赖 tauri crate）+ 独立强杀 harness（§6）。

## 4. Node 侧 `server/sidecar.mjs`（D3 + 可接线管理器）

导出（全部结构化诊断形如 `{kind, code, message, recovery[], ...}`，recovery 为恢复指引数组）：

| 导出 | 行为 |
|---|---|
| `diagnoseSpawnError(err, command)` | `ENOENT` → `NODE_MISSING`（command 为 node 时）/`COMMAND_NOT_FOUND`，含安装/PATH 指引 |
| `listenWithDiagnostics(server, {port, host})` | 包装 `listen`：`EADDRINUSE` → reject 带 `diagnostic`（`kind:'port-conflict'`, `code:'PORT_IN_USE'`），recovery 指引查占用进程（tasklist/netstat）或改 `ATS_PORT`；成功 resolve 实际地址 |
| `acquireLockWithDiagnostics(file, opts)` | 包装 `core.acquireBridgeLock`：`BRIDGE_ALREADY_RUNNING` → 附 `diagnostic`（`kind:'duplicate-start'`，holder pid、锁路径、tasklist 核查与删锁指引）。锁语义本身零改动 |
| `SidecarManager` | `start()`：spawn（stdout/stderr 落日志文件，第 4 个 stdio 为父死看门狗管道）；`error` 事件显式监听 → 结构化诊断；异常退出（非 0 码/信号且非主动 stop）→ `abnormal-exit` 诊断（附日志尾部，识别 `EADDRINUSE`/`BRIDGE_ALREADY_RUNNING` 成因）；诊断同时以 JSON 行落日志。`stop()`：进程树 kill（win32 `taskkill /T /F`，**taskkill 自身 `error` 事件必须监听**，ENOENT 回退 `child.kill`；POSIX 进程组 SIGKILL）+ 等退出 |
| `installParentDeathWatch({fd=3})` | 子进程侧看门狗：读父进程持有的管道，EOF/错误（父死，含被强杀）→ `taskkill /T /F` 回收自身整棵树后退出。fd 不存在则返回 false（独立运行不误杀） |
| `killTree(child)` | 上述进程树 kill 的独立导出 |

接线（集成者合并后）：`index.mjs` 用 `listenWithDiagnostics` 替换裸 `server.listen`，用 `acquireLockWithDiagnostics` 替换裸 `acquireBridgeLock` 调用，启动后 `installParentDeathWatch()`。本泳道不改 `index.mjs`，IT 以「真实 Bridge 现状回归 + 管理器直接管理真实 Bridge」双轨验证。

**实施期实测发现（console 掩盖效应）**：Windows 上若子进程与父进程共享 console，父进程被强杀时 console 关闭语义会连带杀死子进程——这会**掩盖**看门狗/Job 的真实作用，使负控失真。因此 `SidecarManager` 在两个平台都 `detached: true`（Windows 为 DETACHED_PROCESS，POSIX 为独立进程组）；Rust harness 的子进程用 `CREATE_NO_WINDOW`（实测 Rust+DETACHED_PROCESS 下 node 不写 stdout，故改用前者），并以「无 Job 负控」证明强杀后子进程本会存活——回收确系 Job 所致。变异负控 M2（去掉看门狗→孤儿被检出）同样依赖此隔离才成立。

## 5. 测试矩阵（零依赖，`node --test`）

| 文件 | 层 | 覆盖 |
|---|---|---|
| `tests/ats105-sidecar.test.mjs` | UT | ENOENT 结构化诊断；EADDRINUSE 包装（freePort 占位）；重复启动诊断（真实锁）；异常退出诊断；日志文件落 stdout/stderr/诊断；stop 幂等 |
| `tests/ats105-bridge-it.test.mjs` | IT | 真实 Bridge（freePort + ATS_DATA_DIR 隔离 + ATS_PORT）：占端口退出码 1/EADDRINUSE 回归；重复启动 BRIDGE_ALREADY_RUNNING 回归；强杀后陈旧锁接管回归；SidecarManager 管理真实 Bridge（健康检查、日志、stop 回收、强杀→异常退出诊断） |
| `tests/ats105-reap-it.test.mjs` | IT | 桌面壳同构 harness：父进程正常退出（含不 stop 直接 exit）与被 `taskkill /F` 强杀（不带 /T）两种路径下，子进程+孙进程均被回收 |
| `tests/ats105-mutation.test.mjs` | 负控 | M1 去掉 ENOENT 显式处理→红；M2 去掉父死看门狗→harness 检出孤儿→红；未变异对照全绿 |
| `src-tauri/tests/bridge_lifecycle.rs` | Rust UT | stop 杀树、二次 stop 安全、Drop 兜底、Job 句柄关闭即回收（rustc --test 独立编译运行） |

只跑定向测试 + 直接相关既有回归（`tests/preflight-it`、`tests/instance-lock*`），不跑全量。

## 6. Rust / GUI 验证策略

1. `cargo check`（限时）：crates 网络可能不通，超时/失败如实记录。
2. **不依赖 cargo 的实测**：`rustc --test` 直接编译运行 `bridge_lifecycle.rs`；独立 harness（`tools/ats105-probes/job-forcekill-harness.rs`）放入 Job 后①正常退出②被 `taskkill /F` 强杀，由 Node 探针核对子进程树是否被 OS 回收——强杀回收机制得到运行时实证。
3. GUI 整壳运行时回收：**已实测**。`npm --prefix apps/studio ci`（57 包）与 `next build`（静态页 3/3）成功；`cargo build --offline` 经多次续编（与同机并行泳道争用 package cache 锁）产出桌面壳二进制；`tools/ats105-probes/probe-gui-reap.mjs` 驱动真实 Tauri+WebView2 壳实测三场景全过：正常关窗（RunEvent::Exit 回收 node 子进程）、`taskkill /F` 强杀（Job Object 回收）、缺 node（BRIDGE_SPAWN_FAILED 诊断落日志+原生对话框）。环境适配：本机 WebView2 初始化在沙箱内需 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--disable-gpu --no-sandbox`（探针环境措施，非产品改动；Tauri 的配置窗口先于 setup 回调创建，WebView2 初始化挂起会阻塞 setup，故需此适配）。

## 7. WBS 更新器与状态纪律

- `tools/update_wbs_ats105.py`：严格仿 `update_wbs_ats218.py`（surgical `<x:row>` XML patch + 内联字符串，禁 openpyxl 重存）；数字从已提交证据日志读取，缺日志拒绝写；总览缓存用 `wbs_common.totals()` 派生；幂等、任意顺序不降级（终态不降）。
- `wbs_common.py` 仅在 MARKERS 末尾追加 `【ATS-105】`，与更新器同 commit。
- 状态：验收全部实测通过（含 GUI 整壳运行时回收）→「已完成」/100%/剩余 0；若个别项被环境阻断则按纪律置「待审核」并在 T 列 marker 注记未验证项+复现步骤，不得把未验证写成通过。
- 自验只在副本（`.wbs-copy.xlsx` / 临时假根）上跑两遍 + 与既有更新器任意顺序共存，不写真实 `docs/WBS.xlsx`。

## 8. 边界（如实记录）

- GUI 整壳运行时回收已在真实 Tauri+WebView2 壳上实测（正常关窗/强杀/缺 node 三场景）；WebView2 初始化需本机沙箱环境适配（--disable-gpu --no-sandbox），该适配只影响渲染初始化，不影响被测的生命周期代码路径。
- `index.mjs` 接线属集成者（泳道B文件面）；本泳道交付的是可接线导出 + 双轨 IT。
- macOS/Linux 桌面壳未实测（Job Object 为 Windows 专属；POSIX 走进程组 kill + 看门狗）。
- 真实掉电未测（以强杀模拟）。