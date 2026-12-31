# 72 · Tauri 桌面壳与自动测试管理中心（对标主流竞品）

- 契约：`ai-test-tms/v1`（`server/tms/contract.mjs`）
- 桌面壳：Tauri 2（`src-tauri/`），前端资产由 `node tools/build_desktop_frontend.mjs` 幂等组装到 `apps/studio/desktop/`
- 数据来源：本地 Bridge `server/index.mjs` 会话 token 闸门后挂载的 `/api/tms/*`；`<ATS_DATA_DIR>/tms/state.json` + `audit.jsonl`
- 视觉：美漫卡通渲染 + Three.js 真 3D（沿用 `docs/71-UI-COMIC-3D.md` 的本地化 `vendor/three.module.js`，无外网 CDN）

## 1 · 定位与竞品对标

对标对象：TestRail、Qase、Zephyr Scale、PractiTest、Katalon TestOps、LambdaTest、Playwright Test。
定位差异：本工具是 **local-first 桌面 TMS + 既有本地 Playwright 执行引擎的管理层**，不提供云多租户、远程网格或 SaaS 协作；所有写操作均为显式人工署名（`actor`），AI 与自动落库动作恒拒。

| 能力维度 | 主流竞品基线 | 本实现（`ai-test-tms/v1`） | 状态 |
| --- | --- | --- | --- |
| 用例库 / 目录树 / 自定义字段 / 步骤 / 评审流 | TestRail、Qase、Zephyr Scale | `POST /api/tms/cases`、`PUT /api/tms/cases/:uid`、`POST /api/tms/cases/:uid/archive`；版本递增 + `canonicalJson` 摘要校验；`tags`、`refs`、`customFields`、`steps`、`preconditions`、`reviewStatus`（`approved` 需 `reviewer !== approvedBy`） | 已实现 |
| 测试计划、里程碑、环境、构建与执行记录 | TestRail、Zephyr Scale、PractiTest | `POST /api/tms/plans`、`POST /api/tms/plans/:id/results`、`POST /api/tms/plans/:id/close`；步骤级结果、耗时、重试/flaky、来源（manual/automated/junit/csv）、关闭后禁写 | 已实现 |
| Playwright / JUnit XML 摄入与导出 | Playwright Test、Katalon TestOps、LambdaTest | `POST /api/tms/import`（`junit` / `cases-csv`）、`GET /api/tms/export?format=junit\|cases-csv\|json\|markdown`；解析 `failure`/`error`/`skipped`/`flakyFailure`、声明数校验、RFC4180 CSV、往返一致 | 已实现 |
| 需求追溯矩阵与缺陷关联 | PractiTest、TestRail、Qase | `GET /api/tms/matrix`；需求 ↔ 用例 ↔ 结果 ↔ 缺陷四元组，覆盖/执行/缺陷计数与可复算 `digest`；缺陷带本地裁定（`reproducible`/`false-positive`/`needs-dev-fix`）与外部单号 `externalRef` | 已实现 |
| 发布就绪度与质量趋势 | PractiTest（RRI）、Qase、Zephyr Scale | `GET /api/tms/readiness`：覆盖 40% + 执行进度 35% + 缺陷风险 25%，返回全部分量供人工验算，空态 `measurable:false, score:0`；`GET /api/tms/trend` 按运行/日聚合 | 已实现 |
| 回归差异 / flaky / 缺口 / 风险排序 / 仅失败重跑 | Allure TestOps、Testmo、TestRail、Cypress Cloud | `GET /api/tms/compare`（Delta/回归摘要）、`/stability`（`flaky = true` 与理由）、`/gaps`（本地确定性缺口）、`/prioritize`（可解释+人工覆写）、`POST /api/tms/plans/:id/rerun`（anchor 仅失败重跑）；详见 `docs/83-COMPETITOR-FEATURES.md` | 已实现（本地确定性版） |
| 本地只读 Agent/MCP 端点 | Allure TestOps / Testmo / TestRail MCP | `POST /api/tms/mcp`（JSON-RPC 2.0：`initialize` / `tools/list` / `tools/call`，仅 8 个只读工具；写类工具与自动化身份恒拒 `TMS_HUMAN_ONLY_REQUIRED`） | 已实现（只读子集） |
| 人工可审计的操作链 | 企业版合规要求 | `GET /api/tms/audit`；`seq`/`prevEntryDigest`/`entryDigest` 哈希链，每次 `load()` 复演，篡改返回 `TMS_DIGEST_MISMATCH` 且拒绝修复 | 已实现 |
| 桌面原生壳与本地握手 | 本地桌面化形态 | Tauri 2：Rust 读取 `<ATS_DATA_DIR>/bridge-handshake.json`（兼容随机回退端口）并以普通全局 `__ATS_BRIDGE_PORT__` 注入 webview；原生错误弹窗、杀进程 Job Object 与 sidecar 日志；不调用任何 Tauri 前端 API（保持 `UT-CP-029` 冻结契约） | 已实现 |
| 从 Git 项目同步用例元数据 | 与现有 ATS-201 稳定 UID 对齐 | 桌面 UI「同步 Git 用例」读取 `/api/projects/:id/tests` 并写入 TMS 用例库（UID 不重算） | 已实现 |
| 多用户 / RBAC / 云端同步 / 远程网格 | TestRail、LambdaTest、Katalon TestOps | — | 未实现（超出 local-first 范围） |
| AI 自动建单 / 自动裁定 / 自动发布 | 部分竞品的 AI 插件 | — | **恒拒**：`autoCommit`/`autoMerge`/`autoApprove`/`autoRelease`/`release`/`bypass`/`forcePass` 一律 403 `TMS_HUMAN_ONLY_REQUIRED` |
| 手工测试 STEP 附件上传 / 视频 / 富文本模板 | Qase、TestRail | 仅保留文本步骤与结果字段，未做二进制附件上传 | 未实现 |

## 2 · 架构与边界

```
apps/studio/desktop-src/  --(tools/build_desktop_frontend.mjs)--> apps/studio/desktop/
        |  (tauri://localhost, CSP connect-src 127.0.0.1:* / localhost:*)
        |  Rust injects window.__ATS_BRIDGE_PORT__ from bridge-handshake.json
        v
server/index.mjs  --(X-ATS-Token 闸门后)--> server/tms/handler.mjs
                                                |
                                          server/tms/store.mjs
                                                |
                               <ATS_DATA_DIR>/tms/{state.json,audit.jsonl}
```

- **纯核心纪律**：`server/tms/model.mjs` 仅依赖 `node:crypto`，无 `node:fs` / `child_process` / 网络；持久化由 `store.mjs` 注入，`server/` 保持自包含以通过 ATS-211 M3a 整树复制变异测试。
- **安全纪律**：所有写请求需显式人工 `actor`；拒绝 AI 身份（`agent-auto` / `bot-*`）与 7 个禁用自动动作；恒拒路由先于业务分派返回 403。
- **桌面 CSP**：`default-src 'self'`，`script-src 'self' 'unsafe-inline'`，`connect-src 'self' http://127.0.0.1:* http://localhost:*`；Three.js 与 3D 模块均为本地同源资产。
- **冻结的控制面边界**：`generate_handler!` 仍只含 `local_bridge_status`，桌面前端不含 `@tauri-apps` 或 `__TAURI__`（`UT-CP-029` 保持原样不放宽）；目录选择采用手动粘贴绝对路径。
- **构建产物**：`apps/studio/desktop/` 在 `.gitignore` 中，由 `tauri.conf.json` 的 `beforeDevCommand`/`beforeBuildCommand` 自动生成，不进入校验和清单。

## 3 · 验收与证据

- `tests/tms-core.test.mjs`：9/9 纯核心单测（词表、版本与评审门、禁用动作、计划闭环、审计哈希链与篡改检测、JUnit/CSV 往返、矩阵/就绪度/趋势/Markdown）。
- `tests/tms-competitor.test.mjs`：16/16 竞品择优纯核心单测（回归差异含 still-failed 与新增通过不算回归、稳定性/flaky 零重试确定性失败负控、覆盖缺口不双计、可解释排序、anchor 重跑与 rerunAll、本地只读 MCP 与审计链篡改负控）。
- `tests/tms-it.test.mjs`：15/15 真 Bridge 集成测试（freePort + ATS_DATA_DIR 隔离、token 闸门、用例版本与归档、计划/结果/关闭、JUnit/CSV 导入导出、追溯到审计链、禁用动作 403、回归分析/重跑/MCP 403、优先覆写持久化与审计、外来路由不遮蔽、篡改状态拒绝）；合计 31/31。
- `tools/ats-competitor-probes/browser-check.mjs`：真实 Chromium + 同源反向代理验证桌面「回归分析」页（对比、flaky 无误报、注册真实项目需求后的缺口、优先队列、仅失败重跑与审计链），证据 `docs/evidence/COMPETITOR-FEATURES/UI-CHECK.json`（PASS，0 page errors）。
- `src-tauri/tests/handshake.rs`：Rust 握手文件端口解析单测（`rustc --test` 通过）；`cargo check --manifest-path src-tauri/Cargo.toml` 通过。
- 定向回归：`ats211-mutation`、`w7-integration-routes`、`w8-integration-routes`、`ats113-ui`、`ats301-gate` 共 34/34。
- 真实浏览器桌面前端端到端：美漫 3D canvas 1320×230，导入 `examples/sample-playwright` 同步用例、创建计划、JUnit 结果摄入、缺陷登记与 Markdown 报告全链路通过；证据 `docs/evidence/TAURI-DESKTOP-TMS.png`、`docs/evidence/TAURI-DESKTOP-REPORTS.png`。

## 4 · 诚实边界

- 未执行 `tauri build` / `tauri dev` 打包真实 `.exe` / `.msi`（宿主无完整 Tauri 构建链验证；Rust 通过 `cargo check` 与握手单测）。桌面前端通过本地 HTTP + 同源代理在真实浏览器中验证；Rust 端口注入分支仅在源码层核对。
- 未启用 Windows 原生文件夹选择 API（受 `UT-CP-029` 冻结契约约束），项目路径需手动粘贴。
- JUnit/CSV 覆盖 Playwright JUnit reporter 与 TestRail 风格列；未适配全部竞品专有格式（如 Zephyr Scale 的 XLSX 模板）。
- Next 版工作台在本次改造中仍未构建运行（无 `apps/studio/node_modules`）；桌面壳使用独立组装的零 npm 依赖前端，不依赖 Next 构建。
