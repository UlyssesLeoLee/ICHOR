# W3 负载探针补强（CPU 竞争判据）——ATS-217 证据追加

- 锚点：`361ebcc`（dev，W3 波次2 收口中）；node v22.23.4 / win32 x64 / i7-13700F 24 核 31.8GiB
- 触发：W3 并行收口全量 `npm test`（2701 项）首跑 34 失败。分诊：
  - 基线 5 项（ST-ATS-203×4 缺 Playwright CLI + R2-P6 偶发超时）——既有，非本轮引入；
  - IT-SEC/IT-AUD 27 项级联——`security-api.test.mjs` 启动等待仅 80×50ms≈4s，并发 cargo 构建下 Bridge 启动超窗；单独复跑 32 项 0 失败（28 过 4 环境跳过）。已对齐 20s（400×50ms），与 preflight-it/ats210/211/309 同口径；
  - ST-ATS217-PERF COLD/HOT 2 项——全量并行时 cold 4720ms（预算 3000ms），单独复跑 cold 461ms、4/4 过。`measureLoad` 的 health 判据（>500ms）与定时器漂移（>100ms）均未判饱和：亚毫秒 health 在 CPU 被抢占时仍快，同步索引却被拉长 10 倍——W2 升级后的判据仍有盲区。
- 修复：`measureLoad` 增加第三判据——固定同步 CPU 工作量（20k 轮 sha256(1KiB)）。静息校准 41/41/48ms（本机三轮）；阈值 200ms（约 4 倍）。三判据取或；返回增加 `cpuMs`，skip 日志输出。
- 判别力验证（沙箱外、去 NODE_OPTIONS shim 注入执行）：
  - 负控 1 `mutate-server.mjs --kind index-delay`（显式 `--dest .ats217-scratch/mut/server-delay`）→ 独立台架 `st-ats217.mjs --server-root <dest> --only perf`：**ASSERT PERF-INDEX-BUDGET: FAIL cold=4375ms hot max=4401ms**（注入异步延迟不消耗 CPU，工作量探针保持快，预算断言照常执行——必须红，红 ✓）；
  - 恢复台架（真实树、静息）：**ASSERT PERF-INDEX-BUDGET: PASS cold=266ms hot p50=266/p95=333/max=333ms ≤3000ms**，500 条、静态路径——权威预算裁决 PASS；
  - 负控 2 `--kind shared-event-seq` 与并发断言：本树 `examples/sample-playwright` 无 node_modules、真实 @playwright/test 不可达，台架如实 **SKIPPED**（不冒充）。W2 证据（并发 12 判据全真、shared-seq 负控红→绿，见 05/06 号日志）仍为该项的实测记录；本轮改动只触及 `measureLoad`（性能路径），不触及并发逻辑。
- 附带加固：`mutate-server.mjs` 原先省略 `--dest` 时 `path.resolve('')` 落到 CWD，`fs.rmSync(DEST,{recursive:true})` 会指向仓库根（本次被 EBUSY 拦下，未造成损失）。现拒绝 DEST 为仓库根/server 树/仓库祖先。
- 结论：全量首跑 34 失败 = 基线 5 + 负载抖动 29；两项稳健性修复后待静息全量复跑确认回到基线 5。