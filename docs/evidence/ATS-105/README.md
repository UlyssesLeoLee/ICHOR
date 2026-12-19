# ATS-105 证据（W3 波次1 泳道A：Sidecar 生命周期实施）

- 分支：`agent/w3/sidecar`｜实施锚点：`1e6b716`（feat）；设计先行：`034487f`（docs/45）。
- 采集：`bash tools/ats105-probes/collect-evidence.sh`（每份日志头部带 commit/node/platform）。
- W2.4.1 探针 `PROBE.md` 与 `01-probe-sidecar.log` **保留不动**（锚点 `49c96a0`，被探针的是修复前的树）。注意：修复后重跑 `probe-sidecar.mjs`，其 A 节（`spawn().ok()` 缺陷模式）会如实报「源码形状已变化」——这是修复生效的预期结果，不是回归。
- 端口纪律：全部日志/代码无端口字面量，实测端口由 `freePort()` 动态取得；「默认端口（ATS_PORT）」。
- 本任务不产校验和日志（集成者统一重算 CHECKSUMS.sha256）。

## 日志索引与实测结论

| 日志 | 内容 | 结论 |
|---|---|---|
| 02-node-test-ats105-sidecar-ut.log | sidecar.mjs UT（ENOENT/EADDRINUSE/重复启动/异常退出/日志/stop 幂等） | 10/10 通过 |
| 03-node-test-ats105-bridge-it.log | 真实 Bridge IT（占端口/重复启动/陈旧锁接管回归 + 管理器管理真实 Bridge） | 6/6 通过 |
| 04-node-test-ats105-reap-it.log | 桌面壳同构 harness：正常 stop / 裸 exit / 强杀三路，子+孙进程回收 | 3/3 通过（运行时实测） |
| 05-node-test-ats105-mutation.log | 变异负控：M1 去 ENOENT 显式处理、M2 去父死看门狗 | 5/5 通过；mutants red: 2 / 2，对照全绿 |
| 06-st-ats105.log | ST 验收场景（真实进程，7 项） | ST pass: 7 / 7 |
| 07-rust-bridge-lifecycle.log | Rust 生命周期测试（rustc --test 独立编译，不依赖 tauri crate） | 5/5 通过（含 Job 关闭即回收整棵树） |
| 08-job-reap-probe.log | Job Object 探针：exit 不跑析构 / 强杀 / **无 Job 负控** | 3/3 PASS（负控证明无 console 掩盖） |
| 09-cargo-check.log | cargo check --offline（crates 来自本机缓存） | 见日志（通过/受阻如实记录） |
| 10-regression-related.log | 既有相关回归：preflight-it + instance-lock（UT+IT） | 43/43 通过 |
| 11-wbs-copy-check.log | WBS 更新器副本自验（幂等/顺序无关/不降级/缺日志拒写/marker 注册） | RESULT: OK（10 项全 PASS） |
| 12-wbs-copy-twice.log | `.wbs-copy.xlsx` 字面副本两遍自验 + 真实 WBS 零改动核对 | 两遍字节一致；待审核/1/0；marker×1 |
| 13-gui-reap-probe.log | GUI 整壳运行时回收探针（真实 Tauri+WebView2 壳） | RESULT: OK（正常关窗/强杀/缺 node 三场景全 PASS） |

## 关键实测发现

1. **console 掩盖效应**：Windows 上子进程与父进程共享 console 时，父被强杀会连带杀死子进程（console 关闭语义），掩盖看门狗/Job 的真实作用。因此 `SidecarManager` 两平台均 `detached: true`；Rust harness 子进程用 `CREATE_NO_WINDOW`（Rust+DETACHED_PROCESS 下 node 不写 stdout，实测后改用前者）；Job 探针含「无 Job 负控」证明强杀后子进程本会存活。变异负控 M2 在此隔离下才成立（去壳看门狗→孤儿被检出）。
2. **强杀回收双保险**：Node 侧父死看门狗（管道 EOF→taskkill /T 自回收）与 Rust 侧 Job Object KILL_ON_JOB_CLOSE 均经运行时实测（含强杀路径），不是静态分析。
3. **taskkill 自身 ENOENT**：killTree 与 harness 的 taskkill 均监听/检查 error（ATS-102 陷阱），缺失时回退 child.kill。

## 边界与未验证项（如实记录）

- **GUI 整壳运行时回收：已实测**（`13-gui-reap-probe.log`，RESULT: OK）。前端依赖安装（npm ci，57 包）与静态导出构建（next build，3/3 静态页）成功；完整 `cargo build --offline` 与同机并行泳道的 cargo 争用 package cache 锁，经多次续编后产出二进制。探针在真实 Tauri+WebView2 壳上实测：①正常关窗（taskkill 不带 /F，WM_CLOSE→RunEvent::Exit）后 node 子进程被回收；②`taskkill /F` 强杀壳（不带 /T，不跑任何用户代码）后 node 子进程被 Job Object 回收；③PATH 无 node 时 BRIDGE_SPAWN_FAILED（ENOENT）诊断落日志并弹原生对话框。
  - **环境适配（非产品改动）**：本机沙箱内 WebView2 初始化挂起（Tauri 的配置窗口先于 setup 回调创建，挂起会阻塞 setup），探针以 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--disable-gpu --no-sandbox` 使其完成初始化；该适配只影响渲染初始化，不影响被测生命周期路径。
  - 复现步骤：1) `npm --prefix apps/studio ci && npm --prefix apps/studio run build`；2) `cd src-tauri && cargo build`（需 WebView2 运行时）；3) `node tools/ats105-probes/probe-gui-reap.mjs`。
- `server/index.mjs` 接线属集成者（泳道B独占文件面）：本泳道交付可接线导出（listenWithDiagnostics / acquireLockWithDiagnostics / SidecarManager / installParentDeathWatch），IT 以「真实 Bridge 现状回归 + 管理器直接管理真实 Bridge」双轨验证。
- macOS/Linux 桌面壳未实测（Job Object 为 Windows 专属；POSIX 走进程组 kill + 看门狗，harness 代码路径已覆盖但未在 POSIX 真机运行）。
- 真实掉电未测（以强杀模拟）。

## WBS 状态建议

**已完成 / 100% / 剩余 0**：验收四项（重复启动/占端口/异常退出诊断、主窗口退出后子进程回收）全部实测通过，含 GUI 整壳运行时回收（正常关窗+强杀两路）。更新器 `tools/update_wbs_ats105.py` 只在副本自验（`.wbs-copy.xlsx` / 临时假根），真实 `docs/WBS.xlsx` 由集成者统一写。