# ATS-108 证据索引（执行门：取消、子进程树回收与重启恢复）

- 分支 `agent/w3/exec-gate`，基线 dev `22d0e80`；设计 commit `b3b4dc1`，实现 commit `3514c74`。
- 环境：node v22.23.4 / win32 / 零依赖 `node --test`。
- 设计与接线说明：`docs/55-ATS108-EXEC-GATE.md`（§5 给 H 泳道集成者的精确接线；真实 `server/index.mjs` 本泳道未动）。

## 日志清单

| 文件 | 内容 | 结果 |
| --- | --- | --- |
| 01-b01-taskkill-enoent-repro.log | 基线真实 Bridge 复现 B-01（剥离 PATH → /stop → ENOENT 崩溃 + 2 孤儿） | DEFECT REPRODUCED（基线 22d0e80） |
| 02-b03-cancelling-recovery-current.log | 基线现状：cancelling 崩溃窗口恢复 C1 ×3 | 3/3（B-03 已被 509dd12 先期修复，见下） |
| 03-b03-running-recovery-current.log | 基线现状：running 崩溃恢复 ×3 | 3/3 |
| 04-stop-no-orphans-current.log | 基线现状：/stop 后三层树全死 | OK |
| 05-ut-cancel-recovery.log | UT：cancel 13 + recovery 10 | 23/23 pass |
| 06-it-tree.log | IT：真实三层 detached 树 / 真实 ENOENT 降级 / 负控直杀留孤儿 | 3/3 pass |
| 07-it-bridge.log | IT：真实 Bridge stop 无孤儿 / 幂等 400 / 终态拒绝 / 强杀重启 interrupted 历史逐字节无损 / seeded cancelling / 二次重启幂等 / 清理 | 7/7 pass |
| 08-mutation-red-green.log | 变异负控 M1（去 cancelling）/ M2（去 error 监听）/ M3（终态改 cancel）/ M4（禁终态守卫） | 4 组红/原绿全对 |
| 09-m5-wiring-verify.log | M5：docs/55 §5 接线在整树副本上预验证（wired B-01 存活 / unwired 仍崩 / wired 无孤儿 / wired C1 3/3） | 4/4 OK |
| 10-ci-gate-parity.log | CI execgate 步骤 ↔ workflow 双向 parity | OK |
| 11-updater-copy-verify.log | WBS 更新器副本自验（幂等/共存/总览派生/拒写机制） | OK |

## 诚实边界

1. **B-03 时间线**：WBS 风险列指名的「启动恢复集合遗漏 cancelling」在基线 `server/index.mjs:323` 已被先期 commit `509dd12`（ATS-208 复核）修复；本任务交付的是形式化模块（`server/execution/recovery.mjs`）+ 回归 + 变异负控证明判别力，不声称本次修复 B-03。
2. **B-01 交付方式**：`server/index.mjs` 为 H 泳道独占，修复以 `server/execution/cancel.mjs` 模块导出 + docs/55 §5 接线说明交付；M5 已在整树副本上预验证接线有效（真实 index.mjs 未动）。`server/adapters/playwright.mjs:322` 存在同类无监听 spawn，docs/55 §5.4 交集成者裁量。
3. **降级边界**：taskkill 不可用（ENOENT）时回退直杀只覆盖直接子进程；detached 孙进程可能残留（09 日志如实计数 2 个）。正常机器 taskkill 存在，/stop 全树回收（04/06/07 实测）。
4. **真实浏览器项未验证（环境阻断）**：本机无 Playwright CLI/浏览器，孤儿验证用真实 node 三层进程树（detached）替代；W2 ATS-107 的真浏览器证据仅作背景，不冒充本次实测。目标环境装好 CLI 后按 docs/55 §3 复跑。
5. **沙箱环境语义**：沙箱内非 detached 子进程随父退出而死，会掩盖孤儿——harness 全部用 detached:true 使测量真实；Bridge 锁校验的 PowerShell 同步探针在高负载下可阻塞事件循环 10s，IT harness 设 `ATS_LOCK_VERIFY_MS` 大值规避（环境规避，非产品行为变更）。
6. **workflow 文件面**：`.github/workflows/ats-102-build.yml` 不在任务列举文件面内，但 ci_build_gate 的 parity 机制要求加步骤必须两侧同步；该文件无其他泳道独占，做了最小必要扩展（追加同名同命令 execgate 步骤），10 号日志验证双向一致。