# ATS-113 证据 · 可信仓库确认及敏感证据风险提示

- 泳道 H（`agent/w3/session-trust`），设计：`docs/54-ATS113-TRUST-CONFIRM.md`。
- 环境：node v22.23.4 / win32 x64。端口纪律：测试经 `freePort()` 取动态端口，源码/文档无端口字面量；`.log` 内端口为实测动态值，不在 ATS-301 审计扩展名范围。

## 证据与 commit 锚点

| 文件 | 内容 | 产生它的 commit |
|---|---|---|
| `01-st-environment.log` | 浏览器 ST 环境探针：无 Playwright 模块/CLI，**ST browser: 未验证（环境阻断）**，含复现步骤 | `bc2ba9c`（设计 commit，实现前基线） |
| `02-node-test-ats113-all.log` | UT-113-01..08（trust 模块）+ UI-113-01..08（page.tsx 结构/接线，CRLF 归一化）+ IT-113-SETUP/01..08（strict/legacy 双真实 Bridge，freePort + ATS_DATA_DIR 隔离 + git init 隔离 fixture）：**25/25 pass** | `9cd4195` |
| `03-mutants-red.log` | 变异负控（**副本**注入，真实树不动）：M1 run 闸删除（真实 strict Bridge + 预置 state）/ M2 完整性校验删除 / M3 显式 untrusted 拒绝删除 / M4 确认按钮 disabled 规则删除 / M5 先运行后持久化 —— **mutants red: 5 / 5**，同轮未变异对照 **controls green: 5 / 5** | `9cd4195` |
| `04-restore-green.log` | 变异轮后真实树复跑 UT+UI+IT：**25/25 pass**（变异在副本上，真实树无需恢复，复跑证绿） | `9cd4195` |
| `05-regression.log` | 冻结接线回归：discovery-api + security-api + **w3-integration-routes 12/12** + ats211-ui/st/draft + ats310 + ats312-ui + runner + api：**122 pass / 0 fail / 5 skip**（skip 为既有门控：4× ATS402_REAL_CREDENTIAL_STORE、1× sample-playwright 无 node_modules，与本任务无关） | `9cd4195` |

## 验收对照（WBS：未经显式确认不执行新仓库；提示脚本执行权限及 Trace 风险；IT,ST）

| 验收项 | 证据 | 结论 |
|---|---|---|
| 未经显式确认不执行新仓库 | UI：两个运行入口先过 `gateTrust()`（UI-113-06），确认先 POST /trust 再恢复运行（UI-113-05），取消/Escape/遮罩零 run 请求（UI-113-04）；IT：strict 未确认 403 TRUST_CONFIRMATION_REQUIRED（IT-113-02）、完整确认持久化解锁（IT-113-05）、重启存活（IT-113-07）、撤销后任何模式拒绝（IT-113-06） | 实测通过（产品流程 + strict API；默认裸 API 兼容边界见下） |
| 提示脚本执行权限及 Trace 风险 | 服务端词表 EXECUTION_RISKS（script-execution / trace-evidence，UT-113-01）；GET /trust 返回词表（IT-113-01）；UI 逐条渲染服务端标题+详情、全勾才可确认（UI-113-02/03）；部分/未知 acknowledge 原子拒绝 400（UT-113-03/04、IT-113-04） | 实测通过 |
| ST（真实浏览器） | `01-st-environment.log` | **未验证（环境阻断，如实记录）**：无 Playwright 模块/CLI；复现：安装 @playwright/test 与浏览器二进制后先跑 `node tools/ats113-probes/st-browser.mjs` 复核环境再执行浏览器 ST |

## 诚实边界

1. **浏览器 ST 未验证（环境阻断）**：真实渲染/键盘/焦点未测；UI-113 只断言结构与接线，不冒充浏览器实测。WBS 因此置**待审核 100%**而非已完成。
2. **legacy 裸 API 兼容决策**（docs/54 §2.3）：默认模式对从未授信项目保留 ADR-005 命题式契约（冻结基线约 15 个测试文件未授信即 POST /run 期望 202，IT-113-08 守卫）；显式确认由产品 UI 强制，API 级强制需 `ATS_TRUST_CONFIRM=strict`。显式 untrusted 在**任何模式**拒绝。
3. 确认按项目 UID 持久化，不随仓库内容快照失效（与 ATS-202 信任语义一致）；风险文案是告知不是沙箱。
4. **过程如实记录**：首轮回归 UI-211-08 曾红——合并守卫串破坏了冻结逐字断言，已改为独立前置 trust 守卫行并复绿（docs/54 §2.1 回填）；首轮 M1 假失败系副本只拷 server/ 而 `server/ai/triage.mjs` 加载期 import `apps/studio/public/quality.mjs`，已修 copyServer 拷贝范围（docs/54 §5 回填）；首轮回归另有 4 项环境性超时（spawnSync 降级 + 并发争用），串行复跑全绿。
5. 变异负控在 `.ats110-scratch/` 副本上进行，真实源码树从未被注入；scratch 收工前清理。

## 集成者待办（本泳道不碰共享文件）

- `wbs_common.py` MARKERS 追加 `【ATS-113】`（与更新器同 commit）；rebase 冲突保留双方。
- 冻结守卫字面量（`if(dialog||conflict){e.preventDefault();return;}` / `if(dialog||conflict)return;`）已逐字保留，trust 守卫为独立前置行——后续泳道改键盘处理时勿合并。
- 浏览器 ST 补测需环境安装 Playwright（见上复现步骤），补测后可将 WBS 行翻转为已完成。