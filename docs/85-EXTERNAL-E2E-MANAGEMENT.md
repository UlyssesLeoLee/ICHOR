# 85 · 本机外部项目端到端测试管理（ai-external-e2e-catalog/v1）

## 1. 目标与边界

本能力把**本机其他项目的端到端测试**以只读元数据方式登记进 ICHOR，作为后续在平台内选择、计划与执行 E2E 测试的资产目录。

硬边界（与 ICHOR 治理一致）：

- **只读发现、零侵入**：`tools/external-e2e/discover.mjs` 只读取外部文件的路径、大小、mtime 与 SHA-256；不打开外部项目测试代码执行、不修改、不移动、不重命名、不删除任何外部文件。
- **只登记不执行**：本轮不运行任何外部项目测试。TMS 中的用例均为 `reviewStatus=draft` + `customFields.executionStatus=NOT_EXECUTED` + `readOnly=true` + `evidenceEligible=false` + `realNameSignatures=0`。登记不是 PASS，不是 ST 证据，也不是实名人工签字。
- **去重**：只纳入真实独立项目；工作树（`*_wt` / `-wt` / `.claude/worktrees`）、副本（`- 副本` / `copy`）、历史快照（`*-tmp` / `*_poc` / `pime-gate/m1..m5`）与无可执行 E2E 的目录全部记录在 `excluded` 明细中，透明可审计。

## 2. 组件与数据流

| 组件 | 职责 | 关键契约 |
|---|---|---|
| `server/external-e2e/catalog.mjs` | 纯核心（仅 `node:crypto`）：稳定 UID、去重分类、框架分类、命令模板、优先级、TMS cases-csv 生成、目录册校验与摘要 | `ai-external-e2e-catalog/v1` |
| `tools/external-e2e/discover.mjs` | 只读扫描本机根目录，输出 `docs/evidence/EXTERNAL-E2E/discovery.json` / `discovery.md` / `cases.csv` | 目录册 SHA-256 覆盖项目根与每个文件 UID/相对路径/SHA/框架 |
| `tools/external-e2e/register.mjs` | 先备份平台状态，再经本地 Bridge HTTP API 分批导入 TMS 用例（不绕过 human-only 门禁与审计链） | `ai-external-e2e-registration/v1` |
| `GET /api/external-e2e/catalog` | 平台内只读项目概览，校验目录册摘要后才返回 | 409 `EXTERNAL_E2E_CATALOG_DIGEST_MISMATCH` |
| `GET /api/external-e2e/cases?project=<uid>` | 平台内只读 E2E 用例元数据与建议执行命令 | 同上 |

流程序列：`discover.mjs`（只读外部） → `docs/evidence/EXTERNAL-E2E/*` → `register.mjs`（备份 + Bridge API） → 本地 TMS 用例库 / 桌面「用例资产」视图。

## 3. 识别规则

- 扫描根默认 `F:/`、`C:/Users/leo19/Documents`、`C:/Users/leo19/WorkBuddy`，可用 `--roots=` 覆盖。
- 容器重定向：`F:/hermes` 内含运行时/缓存/工具目录，只扫描真实项目根 `F:/hermes/hermes-agent`；`F:/pime-gate` 为 m1..m5 历史门控快照容器，整体排除。
- 可执行 E2E 用例白名单：`.ts/.tsx/.js/.jsx/.mjs/.cjs/.py/.rs/.sh/.ps1/.feature/.go/.java`，且文件名含 `.spec.` / `.e2e.` / `_e2e.` / `test_*_e2e` / `e2e_*` 或路径段为 `e2e` / `uat` / `acceptance` / `playwright` / `cypress` / `wdio`。
- 排除产物与辅助脚本：`.png/.json/.md/.log/.txt` 等、`_output/artifacts/screenshots/tmp/test-results` 等目录、以 `_` 或 `.` 开头的文件，以及 `lib.*` / `run*` / `seed*` / `conftest.py` / `helpers*` / `Invoke-E2E.ps1` 等入口与辅助文件。
- 框架分类：按最近配置文件（playwright / cypress / wdio / pytest）与扩展名逐文件判定（playwright / pytest / rust-cargo / shell / bdd / other-e2e），混合语言项目不会把所有文件误判成同一框架。
- 稳定 UID：`extproj_<sha256(normalizedRoot)[0..20]>`、`ext_e2e_<sha256(root|relPath)[0..20]>`；重复执行发现与注册按 UID 幂等覆盖。

## 4. 当前快照（2027-01-01）

目录册 SHA-256：`58b0a53b0672c5002d6c12062ec0ad1695dea44e2a5324d3ef4a84b74403eea7`

- 纳管真实独立项目 **12** 个，可执行 E2E 用例 **511** 条，排除目录 **57** 个。
- 框架分布：`pytest=226`、`playwright=215`、`other-e2e=44`、`shell=17`、`rust-cargo=9`。
- TMS 导入：13 批全部 HTTP 200，0 错误；平台 TMS 用例总数从 2 增至 513，审计链 `PASS`（22 条）；写前备份 `C:/Users/leo19/.ai-test-studio/tms/state.json.bak-ext-e2e-*` 与 `state.json.bak-ext-e2e-*`。
- 原生 Playwright 项目注册 **0** 个：ICHOR 原生 `POST /api/projects` 仍要求根目录同时存在 `package.json` 与 `playwright.config.*`；当前 12 个外部项目的 Playwright 配置均位于子目录或属多框架混合项目，因此统一经框架无关目录册 + TMS 用例元数据纳管。
- 目录册是扫描时点快照（例如 `F:/AAD` 于 2027-01-01 扫描期间出现并已纳入）；项目变化后重跑下述命令即可增量刷新。

## 5. 使用方式

```bash
# 1) 重新只读发现外部 E2E 资产（不触碰外部项目）
node tools/external-e2e/discover.mjs

# 2) 备份平台状态并增量注册到 ICHOR TMS（不执行外部测试）
node tools/external-e2e/register.mjs

# 3) 在平台内查询目录册与用例（Bridge 启动后）
curl -H "X-ATS-Token: <token>" http://127.0.0.1:<port>/api/external-e2e/catalog
curl -H "X-ATS-Token: <token>" "http://127.0.0.1:<port>/api/external-e2e/cases?project=<uid>"
```

每条用例的 `commandTemplate` 给出建议执行命令（只读文本，不自动执行）。桌面 TMS「用例资产」按 `外部E2E / <项目> / <框架>` 套件与 `external-e2e` 标签可筛选、建计划、关联缺陷。

## 6. 后续工作（未包含在本轮）

- 多框架执行适配器：把 `pytest` / `rust-cargo` / `shell` / 自定义 `other-e2e` 的命令模板接入 Bridge 受控运行与 JUnit 摄入，并执行前要求人工项目信任确认。
- 子目录 Playwright 项目（`tests/playwright` 等）的原生项目注册支持。
- 外部项目源码变更后的增量哈希比对与陈旧用例告警。

本轮未执行任何外部项目代码，未改变外部项目文件，也未签发任何实名人工签字或测试 PASS 结论。
