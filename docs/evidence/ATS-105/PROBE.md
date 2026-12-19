# ATS-105 Sidecar 生命周期探针（W2.4.1）

- 分支：`agent/w2/probes`｜探针锚点：`49c96a0`（被探针的 `src-tauri/`、`server/` 源码即该提交的树）
- 采集：`bash tools/probes-w24/collect-evidence.sh`｜日志：`01-probe-sidecar.log`（头部带 commit/node/platform）
- 脚本：`tools/ats105-probes/probe-sidecar.mjs`（幂等，临时目录自清理；对 `src-tauri/`、`server/` 只读）
- 口径：本探针**只承诺探针，不承诺实施**；不翻转任何 WBS 状态。端口一律以「默认端口（ATS_PORT）」表述，实测端口由 `freePort()` 动态取得，见日志。

## 结论总览

**探针判据中的四项复现全部完成：缺 node 静默失败（静态+同构 harness 证实）、端口被占、重复启动均已实测；主窗口退出后的运行时回收记「未验证」。** 按 W2.4.1 的口径，探针本身通过（所有已实测项行为符合预期），可给 W3 实施提供依据；但运行时回收一项在实施验收时必须补测。

| 项 | 结论 | 关键证据（01-probe-sidecar.log） |
|---|---|---|
| A. `spawn().ok()` 静默吞错（静态） | **通过（缺陷证实）** | `src-tauri/src/lib.rs:48` 的 `.spawn().ok()` 把 `io::Result<Child>` 的 `Err` 变 `None`，`setup` 仍返回 `Ok(())`；`lib.rs:46-47` stdout/stderr 均接 `Stdio::null()`，Bridge 报错也不可见 |
| B. JS harness 同构复现 | **通过** | `spawnSync` 对不存在的二进制报 `ENOENT`；`.ok()` 类包装只返回 `null`，错误文本被丢弃，调用方无法区分「缺 node」与「正常」 |
| C. 端口被占 | **通过（行为已记录）** | 先占住 `freePort()` 取得的端口再以 `ATS_PORT` 启动 Bridge：退出码 1，stderr 为 `EADDRINUSE` 的**未捕获异常裸栈**（无结构化恢复指引）；该 stderr 在 Tauri 路径下被 `Stdio::null()` 吞掉 |
| D. 重复启动（单实例锁） | **通过** | 同一 `ATS_DATA_DIR` 的第二个 Bridge 退出码 1，报 `BRIDGE_ALREADY_RUNNING`，点名 holder pid 并给出 tasklist 核查+删锁恢复步骤（`server/core.mjs` `acquireBridgeLock`） |
| D+. 强杀后陈旧锁接管 | **通过（附加观察）** | `taskkill /F` 不跑 exit 钩子，`bridge.lock` 残留；新 Bridge 按「死 holder」判定陈旧锁并接管启动，数据目录不会被永久锁死 |
| E. 退出回收（静态） | **通过（静态）** | `lib.rs:60` 在 `RunEvent::Exit` 调 `BridgeProcess::stop()`（`kill()+wait()`，`lib.rs:22-23`），`impl Drop`（`lib.rs:29`）兜底；注释明确 Windows 经 `std::process::exit` 退出、不跑析构，Exit 事件是唯一可靠回收点 |
| E. 退出回收（运行时） | **未验证** | 见下 |

## 未验证项：主窗口退出后子进程回收（运行时）

- **原因**：探针不做 Tauri 构建与 GUI 运行。本机 `cargo --version` 实测可用（cargo 1.99.1，见日志 E 节），但完整构建还需前端产物（本 worktree 无 `node_modules`）与 WebView2 运行时，超出探针范围。
- **复现步骤**：
  1. `npm ci` 并构建 `apps/studio` 前端产物；
  2. 在 `src-tauri` 下 `cargo tauri build`（或 `cargo tauri dev`）；
  3. 启动桌面壳，`tasklist /FI "IMAGENAME eq node.exe"` 确认 node 子进程存在；
  4. 关闭主窗口，再次 tasklist 核对子进程是否被回收；
  5. 另测强杀桌面壳（`taskkill /F`）后子进程是否残留（此路径不经过 `RunEvent::Exit`，是静态分析无法覆盖的缺口）。

## 对 W3 的建议

- 可进入实施：把 `.spawn().ok()` 改为显式错误处理（缺 node 时向用户可见地报错）、端口冲突给结构化报错与恢复指引（Bridge 侧已有 `EADDRINUSE` 事实，缺的是捕获与呈现）、保留并回归单实例锁与陈旧锁接管行为。
- 实施验收必须包含上节运行时回收的实测（含强杀路径），不得以静态分析冒充。