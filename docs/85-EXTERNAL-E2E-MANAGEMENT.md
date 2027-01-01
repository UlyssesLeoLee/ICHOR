# 85 · 本机外部项目端到端测试管理（ai-external-e2e-catalog/v1）

## 1. 目标与边界

本能力把**属于项目所有者、且本机确实存在**的其他项目端到端测试，以只读元数据方式登记进 ICHOR，作为后续在平台内选择、计划与执行 E2E 测试的资产目录。

硬边界（与 ICHOR 治理一致）：

- **GitHub 归属权威交集**：只纳入「所有者 GitHub 可访问仓库清单」∩「本机 `git remote get-url origin` 解析出的 `github.com/owner/repo`」∩「存在可执行 E2E 脚本」的项目。归属非本人 GitHub 仓库的目录（例如 `F:/hermes/hermes-agent` 的 origin 为 `NousResearch/hermes-agent`）与无 git origin 的目录（例如 `F:/StarBackend`）一律排除，并在 `discovery.md` 透明列明原因。
- **只读发现、零侵入**：`tools/external-e2e/discover.mjs` 只读取外部文件的路径、大小、mtime、SHA-256 与 `git remote get-url origin`；不打开外部项目测试代码执行、不修改、不移动、不重命名、不删除任何外部文件。
- **只登记不执行**：本轮不运行任何外部项目测试。TMS 中的用例均为 `reviewStatus=draft` + `customFields.executionStatus=NOT_EXECUTED` + `readOnly=true` + `evidenceEligible=false` + `realNameSignatures=0`。登记不是 PASS，不是 ST 证据，也不是实名人工签字。
- **去重与失效归档**：只纳入真实独立主项目；工作树（`*_wt` / `-wt` / `.claude/worktrees`）、副本（`- 副本` / `copy`）、历史快照（`*-tmp` / `*_poc` / `pime-gate/m1..m5`）、第三方容器（`F:/hermes`）与无可执行 E2E 的目录全部记录在 `excluded` 明细中。因归属修正而失效的旧 TMS 登记通过 `POST /api/tms/cases/<uid>/archive` 归档，不物理删除，审计链完整可回放。

## 2. 组件与数据流

| 组件 | 职责 | 关键契约 |
|---|---|---|
| `tools/external-e2e/github-sync.mjs` | 经已认证 `gh api /user/repos?per_page=100&affiliation=owner,collaborator,organization_member` 抓取授权可见仓库清单，生成/校验白名单；不写任何凭据 | `ai-external-e2e-github-ownership/v1` |
| `docs/evidence/EXTERNAL-E2E/github-repos.json` | 权威 GitHub 归属白名单（账号、排序去重的 `full_name`、摘要） | SHA-256 覆盖 `contract + account + repos` |
| `server/external-e2e/ownership.mjs` | 纯核心：origin URL 解析、白名单校验、大小写不敏感归属交集 | 无网络、无子进程、无文件写入 |
| `server/external-e2e/catalog.mjs` | 纯核心（仅 `node:crypto`）：稳定 UID、去重分类、框架分类、命令模板、优先级、TMS cases-csv 生成、目录册校验与摘要 | `ai-external-e2e-catalog/v1` |
| `tools/external-e2e/discover.mjs` | 只读扫描本机根目录并做 GitHub 归属交集，输出 `discovery.json` / `discovery.md` / `cases.csv` | 目录册 SHA-256 覆盖白名单摘要、项目 GitHub 仓库、项目根与每个文件 UID/相对路径/SHA/框架 |
| `tools/external-e2e/register.mjs` | 校验白名单绑定，先备份平台状态，归档失效旧登记，再经本地 Bridge HTTP API 分批导入 TMS 用例（不绕过 human-only 门禁与审计链） | `ai-external-e2e-registration/v1` |
| `GET /api/external-e2e/catalog` | 平台内只读项目概览，校验目录册摘要与绑定白名单后才返回 | 409 `EXTERNAL_E2E_CATALOG_DIGEST_MISMATCH` / `EXTERNAL_E2E_ALLOWLIST_MISMATCH` |
| `GET /api/external-e2e/cases?project=<uid>` | 平台内只读 E2E 用例元数据与建议执行命令 | 同上；非 GET 返回 405 `EXTERNAL_E2E_READONLY` |

流程序列：`github-sync.mjs`（GitHub 权威清单） → `discover.mjs`（只读本机外部 + 归属交集） → `docs/evidence/EXTERNAL-E2E/*` → `register.mjs`（备份 + 归档失效登记 + Bridge API） → 本地 TMS 用例库 / 桌面「用例资产」视图。

## 3. 识别规则

- GitHub 白名单默认 `docs/evidence/EXTERNAL-E2E/github-repos.json`，由 `github-sync.mjs` 生成；`--check` 可检测线上清单漂移。`discover.mjs --allowlist=` 可覆盖路径。
- 归属匹配：`parseGitHubRemote()` 仅接受 `github.com`（HTTPS / SSH / `git@github.com:` SCP / `git://`），规范化 `owner/repo` 后与白名单做大小写不敏感精确匹配，并回写白名单中的规范大小写（例如本机 `F:/MNEMOSYNE` → `UlyssesLeoLee/mnemosyne`；`F:/DOKIPON` → 组织仓库 `SayAtelier/DOKIPON`）。
- 扫描根默认 `F:/`、`C:/Users/leo19/Documents`、`C:/Users/leo19/WorkBuddy`，可用 `--roots=` 覆盖。
- 容器排除：`F:/pime-gate` 为 m1..m5 历史门控快照容器，`F:/hermes` 为第三方 `NousResearch/hermes-agent` 容器，均整体排除；不再对 `F:/hermes` 做子目录重定向。
- 可执行 E2E 用例白名单：`.ts/.tsx/.js/.jsx/.mjs/.cjs/.py/.rs/.sh/.ps1/.feature/.go/.java`，且文件名含 `.spec.` / `.e2e.` / `_e2e.` / `test_*_e2e` / `e2e_*` 或路径段为 `e2e` / `uat` / `acceptance` / `playwright` / `cypress` / `wdio`。
- 排除产物与辅助脚本：`.png/.json/.md/.log/.txt` 等、`_output/artifacts/screenshots/tmp/test-results` 等目录、以 `_` 或 `.` 开头的文件，以及 `lib.*` / `run*` / `seed*` / `conftest.py` / `helpers*` / `Invoke-E2E.ps1` 等入口与辅助文件。
- 框架分类：按最近配置文件（playwright / cypress / wdio / pytest）与扩展名逐文件判定（playwright / pytest / rust-cargo / shell / bdd / other-e2e），混合语言项目不会把所有文件误判成同一框架。
- 稳定 UID：`extproj_<sha256(normalizedRoot)[0..20]>`、`ext_e2e_<sha256(root|relPath)[0..20]>`；重复执行发现与注册按 UID 幂等覆盖。

## 4. 当前快照（2027-01-01，GitHub 归属交集版）

- GitHub 归属白名单：账号 `UlyssesLeoLee`，授权可见仓库 **96** 个，SHA-256 `d84f8997f6fa0c146693a5b172aab26d201c0b8f0981a7d7e4c306675a5e4eb8`。
- 目录册 SHA-256：`cd6dca7530bf4d813cb499ecc4d7f1c49551195b9d43a42e5ab95620154457b8`。
- 纳管真实独立项目 **10** 个，可执行 E2E 用例 **97** 条，排除目录 **61** 个（含 414 条旧登记对应的非交集用例来源 `hermes-agent` 与 `StarBackend`）。

| 本机项目 | GitHub 仓库 | E2E 用例 |
|---|---|---:|
| AAD | `UlyssesLeoLee/AAD` | 63 |
| DOKIPON | `SayAtelier/DOKIPON` | 16 |
| RustGameServer | `UlyssesLeoLee/RustGameServer` | 7 |
| PANTHEON | `UlyssesLeoLee/PANTHEON` | 3 |
| IM1.0 | `UlyssesLeoLee/IM1.0` | 2 |
| MNEMOSYNE | `UlyssesLeoLee/mnemosyne` | 2 |
| GemArc / GMZX / PITHOS / XINGTIAN | 各自同名仓库 | 各 1 |

- 框架分布：`playwright=53`、`other-e2e=17`、`shell=11`、`pytest=10`、`rust-cargo=6`。
- TMS 注册：3 批全部 HTTP 200，0 错误；归档失效旧登记 **414** 条（含 `hermes-agent` 361 条、`StarBackend` 53 条），按审计链归档不物理删除；活跃外部 E2E 用例 **97** 条，平台 TMS 活跃用例总数 **99**（原有 2 + 外部 97），总记录 513，审计链 `PASS`（452 条）；写前备份 `C:/Users/leo19/.ai-test-studio/tms/state.json.bak-ext-e2e-*` 与 `state.json.bak-ext-e2e-*`。
- 原生 Playwright 项目注册 **0** 个：ICHOR 原生 `POST /api/projects` 仍要求根目录同时存在 `package.json` 与 `playwright.config.*`；当前 10 个外部项目的 Playwright 配置均位于子目录或属多框架混合项目，因此统一经框架无关目录册 + TMS 用例元数据纳管。
- 目录册是扫描时点快照；GitHub 仓库或本机项目变化后重跑下述命令即可增量刷新。

## 5. 使用方式

```bash
# 0) 刷新并校验 GitHub 归属白名单（仅元数据，不含凭据）
node tools/external-e2e/github-sync.mjs
node tools/external-e2e/github-sync.mjs --check

# 1) 重新只读发现外部 E2E 资产并做 GitHub 归属交集（不触碰外部项目）
node tools/external-e2e/discover.mjs

# 2) 备份平台状态、归档失效登记并增量注册到 ICHOR TMS（不执行外部测试）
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
