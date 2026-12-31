# 83 · 竞品功能调研与择优引入（2026-12-30）

> 方法：以竞品官方路线图、发布说明与文档为事实源，抽取可复用能力，对照 `docs/72-TAURI-DESKTOP-TMS.md` 与 `server/tms/` 现有实现做差距分析，再按「本地优先、确定性可复算、人工署名可控、不引入云端依赖」四条准则择优引入。不复制任何竞品专有代码或商业实现。
> 调研基准日：2026-12-30。竞品能力随版本与套餐变化，商业对比须以厂商官网为准。

## 1 · 竞品官方事实源

| 竞品 | 官方来源 | 2026 年关键能力 |
|---|---|---|
| TestRail（Sembi） | https://www.testrail.com/roadmap/ ; https://www.testrail.com/blog/testrail-10-5/ ; https://www.testrail.com/blog/testrail-10-2 | Sembi IQ AI 用例/脚本生成（Cloud only）、**AI Test Prioritization**（按执行历史/缺陷/flaky 信号排序，逐条给出理由并允许完整人工覆写）、**Jira Test Coverage Check**（定位零覆盖需求）、MCP open beta（Cloud only）、Dark Mode & High Contrast、Markdown 导入导出、Trash & Recovery |
| Allure TestOps / Allure Report | https://allurereport.org/docs/test-stability/ ; https://allurereport.org/docs/sorting-and-filtering/ ; Allure TestOps 26.x 发布说明 | **Launch comparison / Delta matrix / Regression summary + "Only status changes" 过滤**；**flaky 检测与 AQL `flaky = true`**；稳定性标记（Flaky / Retried / Fixed / Regressed / Malfunctioned / New）；内置 MCP server（public beta） |
| Cypress Cloud | https://on.cypress.io/cloud/features/smart-orchestration/rerun-optimization ; https://www.cypress.io/releases/re-run-optimization-ga-re-run-only-failed-tests ; https://docs.cypress.io/faq/questions/dashboard-faq.html | **Re-run Optimization GA**：基于最新已完成 anchor run，仅重跑失败用例/失败 spec（granularity 可选、rerun group ID、完整重跑 opt-out）；Spec Prioritization；Run Checks；Cloud CLI 1.0 |
| Testmo（Sembi） | 官方 2026 发布信息（AI Gap Analyzer / MCP / write-capable REST API） | **AI-powered Gap Analyzer**（需求 vs 用例覆盖缺口）、托管 MCP server、手工+探索式+自动化统一报表（cloud-only，无自托管） |
| Xray / Zephyr | https://getxraydocs.atlassian.net/wiki/spaces/XRAYCLOUD/pages/1646821392/Xray+Cloud+Xray+Enterprise+Cloud+14.0.0+Release+Notes ; Zephyr 官方路线 | Rovo Test Plan Summarizer、AI 生成用例/脚本（分层开放）、Jira 原生追溯与版本化（强绑定 Jira Cloud/Data Center） |
| Playwright | 官方 2026 发布说明 | 命名 `lock`、Aria/DOM/Screen 快照、Perfetto reporter、HTML duration waterfall、本地 Trace Viewer；**无用例管理层** |

## 2 · 结构性空白（择优依据）

1. 主流管理套件的 AI 与 MCP 几乎全部为云端或高阶套餐：TestRail AI 全 Cloud、Testmo 无自托管、Xray/Zephyr 强绑定 Jira、Cypress Cloud 分析全云、Allure TestOps 自托管需 PostgreSQL/RabbitMQ/S3/Redis 与按席位付费。Playwright/Allure Report 完全本地但缺少用例与回归分析管理层。
2. 2026 年的竞争重心已从「存用例」转向**回归差异分析、flaky 可查询、缺口分析、失败优先与失败重跑**，这些原语均可本地确定性计算，不依赖云端 LLM。
3. 本地优先产品的差异化不是「也有 AI」，而是 **AI/agent 可读但受控**：只读本地 MCP 端点 + 全部写操作人工署名 + 零外传，契合 `docs/01-RESEARCH-DECISIONS.md` ADR-005/ADR-006 与 `docs/72-TAURI-DESKTOP-TMS.md` 安全纪律。

## 3 · 择优清单与落地映射

| 竞品特性 | 来源 | 是否引入 | 本地实现（`ai-test-tms/v1`） | 取舍理由 |
|---|---|---|---|---|
| 回归差异 / Delta matrix / 仅状态变化 | Allure TestOps 26.3.1.1 | ✅ | `compareRuns()` + `GET /api/tms/compare` | 纯确定性集合比对，输出 new/fixed/regressed/still-failed/still-passed/removed/unchanged 与回归摘要；`changesOnly` 仅保留状态变化，不把新增/移除用例当作状态变化；新增通过用例不计入回归 |
| 稳定性标记与 flaky 可查询 | Allure Report / TestOps `flaky = true` | ✅ | `analyzeStability()` + `GET /api/tms/stability?flaky=true` | 采用 Allure 官方「状态反复变化 ≥2 次 + 连续 5 次相同结果重置」与重试失败率两种可复算算法，附理由与可查询标记 |
| 覆盖缺口分析（Gap Analyzer） | Testmo / TestRail Jira Coverage Check | ✅（确定性版） | `analyzeCoverageGaps()` + `GET /api/tms/gaps` | 只做本地需求↔用例↔结果↔缺陷事实比对与建议，**不调用云端 LLM、不自动写用例** |
| 风险排序 + 人工覆写 | TestRail AI Test Prioritization / Cypress Spec Prioritization | ✅（确定性版） | `prioritizeCases()` + `GET/POST /api/tms/prioritize` | 按优先级、缺陷密度、近期失败、flaky、历史信号给出 Very High→Low 与逐条理由；`POST` 需具名人工 `actor`，`overrides` 完整覆写持久化到 `state.json` 并追加 `priority.override` 审计记录 |
| 仅重跑失败用例/失败套件 | Cypress Cloud Re-run Optimization GA | ✅ | `buildRerunPlan()` + `POST /api/tms/plans/:id/rerun` | 以 rerun group 中最新已完成运行为 anchor，支持 `failed-tests` / `failed-suites` / `all` 与 `rerunAll` opt-out；`skipped`/`retest` 不算失败；人工 actor + 唯一计划 ID + 审计链 |
| 本地只读 MCP 端点 | Allure TestOps / Testmo / TestRail MCP | ✅（只读子集） | `handleMcpJsonRpc()` + `POST /api/tms/mcp` | JSON-RPC 2.0 `initialize`/`tools/list`/`tools/call`，仅暴露只读工具；任何写类工具与 AI 身份返回 403 `TMS_HUMAN_ONLY_REQUIRED` |
| AI 用例/脚本自动生成 | TestRail / Xray / Testmo | ❌ | 已有 `server/ai/` 提案层；不新增自动落库 | 云端 LLM 依赖、外传风险；ADR-006 要求提案与审阅分离，禁止自动落 Git |
| Jira 原生双向语义 / 多 JQL 集成 | Xray / Zephyr | ❌ | 仅保留 `externalRef` 字符串 | 绑定 Jira 生态，超出 local-first 边界 |
| SaaS 多租户 SSO / 云端设备网格 / 云 Replay | Cypress Cloud / LambdaTest / TestRail Enterprise | ❌ | 已有 OIDC/RBAC/S3/远程 Runner 本地栈 | 需外部授权环境与席位合同，当前 `NOT_SEALED` |
| 手工步骤二进制附件 / 视频上传 | Qase / TestRail | ❌ | 文本步骤 + 证据路径字符串 | 避免把大体积二进制塞入单文件 state.json |

## 4 · 落地验收与诚实边界

- 实现位于 `server/tms/competitor.mjs`（纯核心，仅依赖 `node:crypto`，沿用 TMS 纯核心纪律），由 `server/tms/handler.mjs` 挂载；桌面前端 `apps/studio/desktop-src/` 新增「回归分析」面板展示差异、flaky、缺口与优先队列。
- 单测 `tests/tms-competitor.test.mjs` 覆盖算法确定性、边界、审计链篡改负控与人工门禁；集成测试 `tests/tms-it.test.mjs` 覆盖真实 Bridge HTTP 路由、403 人工门禁与审计链。桌面前端要求人工填写实名 `actor`（不再预填 `local-qa`），`local-qa` 仅保留为平台自身自测摄入身份。
- **诚实边界**：这些是竞品同类能力的**本地确定性等价实现**，不宣称与云端 AI 模型效果等价；MCP 仅只读，不提供外部 agent 写权限；所有统计基于本地 `tms/state.json` 中的历史结果，数据质量取决于实际摄入。
