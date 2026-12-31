# ATS-BL-001 v0.1 缺陷／设计基线冻结与 ADR（v0.1.1 基线）

- 基线对象：AI Test Studio，源码基线 commit `c68bc0c`（branch `agent/m3/seikoist-146-fe4e9eff0e48`）
- 冻结日期：2026-11-03；冻结目标版本：v0.1.1（阶段 S1）
- 上游依据：`docs/02-REQUIREMENTS.md`（FR/NFR）、`docs/03/04`（设计）、`docs/07/08/09`（UT/IT/ST）、`docs/14-REVIEW-VERIFICATION.md`、`docs/13-ROADMAP.md`、`docs/WBS.xlsx`「开发WBS」
- 原始执行证据：`docs/evidence/ATS-101/`（01 单元/集成测试、02 Runner 缺陷复现、03 构建约束、04 接口面与错误码）
- **复现脚本已入库**：`tools/ats101-probes/`（下文 §4 每项缺陷均注明对应脚本与命令；脚本在仓库内可直接重跑，不再依赖仓库外的临时沙箱）
- 状态标记沿用仓库约定：`IMPLEMENTED` ＝ 代码能力存在；`DESIGNED` ＝ 仅设计。**本文件不得把设计中的能力称为已实现。**

## 1. 结论摘要

v0.1 的**代码能力基线成立**：Node Bridge 的项目登记、静态索引、受控源码读写、Runner 调度、状态/事件/证据归档链路已实现，20 项 UT/IT 全绿（`docs/evidence/ATS-101/01-node-test.log`）。ATS-401 在此基线上新增 Agent 契约层与 83 项测试后，`npm test` 为 **103 项全通过**（`docs/evidence/ATS-401/01-node-test.log`）。

但**v0.1.1 不能按当前源码进入实机验收**，原因有 3 项阻断（§4）。其中 B-01 是单点致命缺陷：Bridge 传给 Playwright Test CLI 的参数向量包含两个**不存在的选项**，导致任何真实浏览器执行在参数解析阶段即失败，`summary=null`、`artifacts=[]`。该缺陷同时使 24 项 ST 中依赖真实运行结果的 ST-008/009/010/011/012/017/024 无法开展。

**要件分类口径（§2.1/§2.2）**：42 条要件中 **9 条有真实执行证据**，**3 条（FR-009/011/014）仅有测试双桩证据、真实链路被 B-01/B-03 阻断**，其余为待实测或仅设计。

> **状态更新（ATS-106 修复 B-01 之后 / ATS-107 交付时）**：本节表格记录的是 **B-01 修复前**的基线，作为缺陷成因的证据保留。修复后的实测结论是——**FR-009（启动全部测试）与 FR-014（JSON/HTML/Trace 归档）的真实链路已由 ATS-107 通过产品源码验证**（真实 Chromium 上 1 PASS 1 FAIL，`report.json` 与真实 `trace.zip` 均已归档，逐条判定、计数器与错误信息均与独立的 Playwright CLI 直跑一致——该一致性以**两边都用默认的浏览器安装位置**为前提，Bridge 的 runner 环境是封闭的，宿主的 `PLAYWRIGHT_BROWSERS_PATH` 不会传给它；详见 `docs/31-REAL-BROWSER-FIXTURE.md`、`docs/evidence/ATS-107/`）。**FR-011（停止运行）仍只有双桩证据**：B-03 的停止语义卡死缺陷未修，且 B-01/B-03 要求同批修复与回归（§4 B-03），本票未触及。

Tauri 编译失败已定位到**四个互相独立的成因**（§4 B-02）：msvc 链缺 **MSVC C++ 构建工具工作负载**（环境问题）；**仓库缺少 `src-tauri/icons/icon.ico`**（仓库内容缺陷，全新 clone 永远无法满足，仅装 MSVC 不能修复）；gnu 链的编译器与运行时库不匹配；gnu 链 cdylib 的导出序号超出 PE 上限。**成因清单尚未穷尽**：在补齐 `.ico` 并换成带完整运行时的 MinGW GCC 后，`cargo check`（类型检查，**不链接最终产物**）通过，但 `cargo build` 在链接 cdylib 时仍失败（`ld.exe: error: export ordinal too large: 90774`）。msvc 链的最终链接在本机无法验证，因此 **B-02 的成因清单在 msvc 链 `cargo build` 通过之前不视为穷尽**。

## 2. 实现状态基线（已实现／待实测／未实现）

> **分类口径**：本节区分三档。**真实证据** ＝ 用真实组件（真实 HTTP、真实文件 IO、真实浏览器）执行过的测试。**仅 mock 证据** ＝ 只在测试双桩下执行过，真实链路未成立。**待实测** ＝ 代码路径存在但缺真实机器证据。

### 2.1 已实现且有真实执行证据（9 项要件）

| 要件 | 能力 | 已执行证据 | 证据强度 |
|---|---|---|---|
| FR-001 | 本地项目登记与校验 | UT-CORE-001、UT-CORE-004、IT-API-001 | 真实 HTTP |
| FR-004 | 静态测试索引（heuristic） | UT-CORE-002、IT-API-002 | 真实 HTTP |
| FR-007 | SHA-256 乐观锁保存 | UT-CORE-003 | 真实文件 IO |
| FR-012 | 运行历史不覆盖 | IT-API-003 | 真实 HTTP |
| FR-016 | 报告摘要解析 | UT-RPT-001 | 真实 JSON（且已用真实 Playwright report.json 复核，§4 B-01 场景 B） |
| NFR-002 | Token/Origin/Host 防护 | IT-SEC-001、IT-SEC-002 + raw socket 实测 | 真实 HTTP |
| NFR-003 | 路径穿越/越界阻断 | UT-SEC-001 | 真实文件 IO |
| NFR-005 | 零迁移与夹清理 | UT-CORE-005、IT-API-CLEANUP、IT-RUN-MOCK-CLEANUP | 真实进程 |
| NFR-011 | 错误可定位 | IT-API-SETUP + §3.2 全量错误码实测 | 真实 HTTP |

### 2.2 代码存在、真实链路被阻断（3 项要件，仅 mock 证据）

| 要件 | 能力 | 现有证据 | 阻断原因 |
|---|---|---|---|
| FR-009 | 启动全部测试 | UT-RUN-001、IT-RUN-001、IT-RUN-MOCK-SETUP（**仅 mock CLI**） | **B-01**：真实浏览器链路 100% 失败（§4） |
| FR-011 | 停止运行 | IT-RUN-MOCK-002（**仅 mock CLI**） | **B-01** + **B-03**：真实链路未成立，且停止语义存在卡死缺陷（§4） |
| FR-014 | JSON/HTML/Trace 归档 | IT-RUN-MOCK-001（**仅 mock CLI**） | **B-01**：真实执行在参数解析阶段即失败，无任何产物；对照实验见 §4 B-01 场景 B |

> 这 3 条**不得计入「已实现且有真实证据」**。其 `IMPLEMENTED` 标记仅表示代码路径与测试双桩存在，与 ADR-010「mock 不能作为 CLI 参数证据」一致。

### 2.3 已实现但待实测（代码路径存在，缺真实机器证据）

| 要件 | 状态 | 待实测项 | 关联 ST |
|---|---|---|---|
| FR-002 | IMPLEMENTED | Git branch/commit/dirty 与 Git CLI 一致性 | ST-002 |
| FR-003 | IMPLEMENTED | 零迁移导入真实仓库 | ST-001 |
| FR-005 | IMPLEMENTED | 关键字检索可用性 | ST-003 |
| FR-006 | IMPLEMENTED | 源码浏览/编辑与 1MB 边界 | ST-004 |
| FR-008 | 部分实现 | 流程投影与复杂代码共存 | ST-007 |
| FR-010 | IMPLEMENTED | 指定脚本执行（依赖 B-01 修复） | ST-009 |
| FR-013 | IMPLEMENTED | 日志轮询与错误展示 | ST-024 |
| FR-015 | IMPLEMENTED | 证据下载与哈希一致 | ST-011、ST-016 |
| FR-017 | IMPLEMENTED | 需求关系读取 | ST-018 |
| FR-018 | IMPLEMENTED | 事件审计与 JSONL | ST-012 |
| FR-019 | IMPLEMENTED | 外部编辑冲突 | ST-006 |
| FR-020 | 部分实现 | Next 构建已通过；Tauri 见 §4 B-02 | ST-021、ST-022 |
| NFR-001 | 基础具备 | 断网可用 | ST-013 |
| NFR-004 | 部分具备 | 证据哈希一致 | ST-016 |
| NFR-007 | 部分 | 三 OS 便携 UI | ST-020 |
| NFR-008 | 部分（**已发现卡死缺陷**） | 重启恢复；B-03 阻断，详见 §4 | ST-017 |
| NFR-010 | 部分 | 原子写与半写保护 | UT-DATA-001（ST 无对应项） |

### 2.4 未实现（仅设计，P1/P2）

FR-021（`--list` 权威发现）、FR-022（AST 受控反写）、FR-023（WDIO Tauri）、FR-026（图谱血缘）、FR-027（密钥存储）、FR-028（远程/CI）、FR-029（Agent 自主探索）、FR-030（多用户 RBAC）；NFR-006（性能指标）、NFR-012（依赖 SPDX/SBOM）。

**FR-024（AI 生成）与 FR-025（AI 诊断）的能力本身未实现**：仓库未接入模型提供商，也没有把模型输出写入仓库、更新 expected result 或创建 Git commit 的代码路径。两者依赖的 Agent 契约层已实现（§2.6），但**契约层不等于能力**。

**未实现的 P0 功能项为 0 项**；上述均为 P1/P2 范围，对应 WBS ATS-201 及以后。

### 2.5 覆盖率量化

- 测试设计总数 158（UT 93 / IT 41 / ST 24）；**已执行通过 103，待执行 55**。
- **ST 实机执行 0/24**。UT/IT 通过**不等于** ST 验收（见 `docs/09-ST-TEST-DESIGN.md` 退出条件）。
- 42 条要件中，有 ≥1 条已执行测试覆盖者 15 条：其中 9 条为 v0.1 的真实执行证据、3 条仅有测试双桩证据（FR-009/011/014）、3 条为 ATS-401 的 Agent 契约层测试（FR-024/025/NFR-009）。**「有已执行测试覆盖」不等于「该要件已实现」**——FR-024/025 覆盖的是契约层，AI 生成与诊断本身未实现，其能力状态仍为 `DESIGNED`（详见 §2.6）。
- **P0 FR-001~020 中 12 条无任何已执行测试**（FR-002/003/005/006/008/010/013/015/017/018/019/020）。
- RTM 引用的测试 ID **无悬挂**（`tests/rtm.json` 引用的 158 个测试 ID 均在设计表中存在；另有 1 个 `TBD` 占位符非测试 ID）。

### 2.6 Agent 契约层（ATS-401，S4/v0.4.0）

`server/agent.mjs` 实现了 Agent 契约 v1（`agent-contract/v1`）：请求必须带作用域、预算与输入出处；角色（planner/generator/triage/healer）对应能力白名单；产出为待审提案，提案人不得自审；diff 必须符合白名单语法，白名单里出现的目标路径必须落在作用域内且为测试脚本文件。

**权限边界是机制而非约定**：契约层的源码只 import `node:crypto` 与 `node:path` 且不含任何 I/O 调用（由静态检查 + 11 项负控守护；**不是**「物理上无法」——真正的隔离属平台侧 ATS-403）；写入与提交类能力在请求层一律被拒；提案的 `approval` 恒为 `pending`。

**这一节不改变 FR-024/025 的能力状态**：契约层是这两条要件的**前置依赖**，不是它们本身。模型提供商适配器（ATS-403）与 API Key 存储、外传知情授权（ATS-402）**已实现**，但**模型输出仍不写入仓库**——仓库中**没有**把模型输出写入仓库、更新 expected result 或创建 Git commit 的代码路径；且**未用真实模型与真实密钥端到端验证**（只有注入 `fetch` 的确定性验证）。详见 `docs/17-AGENT-CONTRACT.md`、`docs/30-MODEL-ADAPTER.md` 与 `docs/evidence/ATS-401/`。

## 3. 接口约束清单（以实测为准）

### 3.1 HTTP 接口面

Bridge 仅监听 `127.0.0.1:<ATS_PORT>`（默认 4577）。状态类 API 需 `X-ATS-Token`；`/api/session` 由 Origin allowlist 保护。实测完整清单与状态码见 `docs/evidence/ATS-101/04-api-surface.log` §4.1。

| 方法 | 路径 | 鉴权 | 实测 | 说明 |
|---|---|---|---|---|
| GET | `/api/health` | 公开 | 200 | 版本/健康 |
| GET | `/api/session` | Origin allowlist | 200 | 进程级随机 token（48 hex），重启即失效 |
| GET | `/api/projects` | token | 200 | 含实时 git branch/commit/dirty |
| POST | `/api/projects` | token | 201 | 需 `package.json` + `playwright.config.*` |
| GET | `/api/projects/:id/tests` | token | 200 | 静态索引 + heuristic 警告 |
| GET | `/api/projects/:id/source?file=` | token | 200 | `{file,content,hash}` |
| PUT | `/api/projects/:id/source` | token | 200 | 需 `baseHash`，SHA-256 不匹配则 409 |
| POST | `/api/projects/:id/run` | token | 202 | `{file}` 缺省＝全部；同项目并发 409 |
| GET | `/api/projects/:id/lineage` | token | 200 | 读 `.aitest/*.json`，只读 |
| GET | `/api/runs` | token | 200 | 历史列表，日志以 `logLength` 返回 |
| GET | `/api/runs/:id` | token | 200 | 运行状态/日志/summary/artifacts |
| POST | `/api/runs/:id/stop` | token | 200 | Windows `taskkill /T /F`，Unix SIGTERM |
| GET | `/api/runs/:id/events` | token | 200 | `events.jsonl` 追加事件 |
| GET | `/api/runs/:id/artifact?file=` | token | 200 | 越界拒绝；`Content-Disposition: attachment` |
| GET | `/api/diagnostics` | token | 200 | runtime/platform/limitations[]，含 `agentContract` 状态 |
| GET | `/api/agent/contract` | token | 200 | Agent 契约 v1 描述（角色/能力/禁用清单/预算上限/错误码） |
| POST | `/api/agent/validate` | token | 200/400 | **只校验** Agent 请求是否满足契约；不调用模型，不写项目；违反契约返回 400 + `AGENT_*` 错误码 |

**接口硬约束**（下游改动必须同步，违反即静默失效）：

1. **默认端口 4577 在发布源码中被硬编码在 6 处**（不含文档与测试数据）。改端口须同步全部，否则 UI 与 CSP 会指向错误端口：

   | # | 位置（file:line） | 作用 |
   |---|---|---|
   | 1 | `server/index.mjs:138` | 默认值 `process.env.ATS_PORT\|\|4577` |
   | 2 | `apps/studio/lib/api.ts:106` | API Base（服务端渲染分支） |
   | 3 | `apps/studio/lib/api.ts:113` | API Base（端口为 3000 时） |
   | 4 | `apps/studio/lib/api.ts:115` | API Base（Tauri 协议） |
   | 5 | `apps/studio/lib/api.ts:119` | API Base（默认分支） |
   | 6 | `apps/studio/public/fallback.html:24` | 便携 UI 页脚文本 `LOCAL BRIDGE · 127.0.0.1:4577` |

   另有 6 个文件**非运行时数据**引用了端口，不影响运行时行为，但会显示过期端口，须一并更新：`start.ps1:8-9` 与 `start.sh:4`（启动脚本打印/打开的 URL）、`tests/test-cases.json`（测试用例输入数据）、`tools/generate_test_docs.py:416,422,550`（`tests/test-cases.json` 的生成器，重新生成会把旧端口写回去）、`test-cases.xlsx`（3 处，测试用例输入数据）、`tools/update_wbs_ats216.py`（WBS 备注**文本**里的端口，值不生效）、
   文档类的端口提及另计，见下。
   本清单由 `tools/ats101-probes/scenario-d-port-audit.mjs` 自动比对源码与本文档，**按 `file:line` 逐条校验**，遗漏即报错。
   **审计范围**：扫描仓库内全部 `.mjs/.js/.ts/.tsx/.html/.rs/.json/.md/.ps1/.sh/.py` 文件（跳过 `node_modules/`、`.git/`、`.next/`、`out/`、`dist/`、`target/`、`test-results/`、`playwright-report/`、`.multica/`、`.workbuddy/`、`.ats217-scratch/`），另加 `test-cases.xlsx` 这一个 zip 容器（其单元格数据是 deflate 压缩的，须解压后扫描）。
   **三类判定规则**：以**文件是否参与运行**为准，不以文件所在目录为准。命中端口的文件分三类——
   (a) **运行时硬编码**：其端口值会实际生效，必须逐处同步（即上表的 6 处）；
   (b) **非运行时数据提及**：数据/脚本只显示或复制端口值，不影响运行行为，须一并更新但可批量处理（即上列的 6 个文件）；
   (c) **文档提及**：纯文字描述端口，不影响任何行为——判定依据是**文件扩展名**：任何以 `.md` 结尾的文件都属此类，无论它位于 `docs/` 下还是仓库根（如 `README.md`）；此外 `tools/ats101-probes/` 下的脚本也属此类（探针脚本必须写明它审计的端口）。
   (d) **实测证据产物**：docs/evidence/ 目录下由探针写出的 JSON 观测端口值（如 ST-014 负控记录的目标端口），是输出而非硬编码点，单列统计且不计入 (a)–(c)。
   探针按这三类分别统计并逐文件列出，**新增一份提到端口的文档也会被自动纳入 (c) 类统计**，不会被误判成运行时硬编码。
   **(c) 类的统计口径**：统计范围是**除本文件与 `tools/ats101-probes/` 探针目录之外的全部 `.md` 文件**（以及其它探针目录下的 `.mjs` / `.sh` 脚本——它们同样只是叙述自己审计的端口），共 **17 个文件共 60 处提及**（`README.md` 4 处、`docs/04-DETAILED-DESIGN.md` 1 处、`docs/08-IT-TEST-DESIGN.md` 2 处、`docs/09-ST-TEST-DESIGN.md` 1 处、`docs/11-SECURITY-RISK.md` 1 处、`docs/12-DEPLOY-OPERATIONS.md` 4 处、`docs/22-FRONTEND-EXPORT.md` 29 处、`docs/28-QUALITY-OVERVIEW.md` 1 处、`docs/39-DEV-WBS-2026-12-W2.md` 2 处、`docs/29-REMOTE-SCHEDULING.md` 3 处、`docs/evidence/ATS-214/reviewer-probes/README.md` 3 处、`tools/ats214-probes/run-reviewer-probes.sh` 1 处、`tools/ats214-probes/st-ats214.mjs` 1 处、`tools/ats215-probes/st-ats215.mjs` 2 处、`tools/ats216-probes/browser-check.mjs` 2 处、`tools/ats216-probes/collect-evidence.sh` 1 处、`tools/ats502-probes/audit-scheduling-core.mjs` 2 处）。该数字由探针实测得出并断言，改动上述任一文件的端口提及后，探针会报 `RESULT: MISMATCH`。`docs/evidence/ATS-101/` 下的 `.log` 证据文件**不在扫描的扩展名范围内**，其中的端口字面量不计入这 60 处。
   因此本节所列清单是**源码硬编码点**的完整清单，而非全仓库端口字面量的完整清单；文档类提及不要求逐条列出，但换端口时同样须一并更新。
2. **`ATS_PORT` 非默认时的 UI 可用性（ATS-110 已部分解决）**：修复前实测 bridge 在 19988 端口正常启动，但 CSP 与 `api.ts` 仍指向默认端口，UI 不可用。ATS-110 后：CSP `connect-src` 改为跟随实际绑定端口的动态模板（`server/index.mjs:1613`），Bridge 自 serve 的 UI 走同源，**任何端口（含冲突回退的随机端口）天然可用**；跨源上下文（Next dev server / Tauri 壳）的接线分两段：`api.ts` 的 `root()` 注入分支已就位（读 `window.__ATS_BRIDGE_PORT__`，整数校验后优先返回实际端口基址）；**壳侧注入尚未实现**（属后续任务：壳读握手文件后向 WebView 注入该变量），因此跨源上下文在无注入时仍回退固定默认端口分支。上表第 2–5 项的固定默认端口分支保留作此回退。
3. **Host 白名单绑定实际端口**：`server/index.mjs:1598` 的正则含 `${LISTEN_PORT}`（实际绑定端口，ATS-110 前为 `${PORT}`），回退端口下非法 Host 仍 403、正确 Host 放行。
4. **仅可信本地项目**：不自动安装依赖，不接受任意 CLI 字符串（`spawn(..., shell:false)`）。

> W3/ATS-105：原第 9 处（`src-tauri/src/lib.rs` 的 `ATS_PORT` 硬编码，已随修复移除，不再保留行号引用）——桌面壳不再固定端口环境变量，默认端口由 Bridge 自身派生（`server/index.mjs` 的 `process.env.ATS_PORT||默认端口（ATS_PORT）`），壳侧 spawn 改为显式错误诊断。见 `docs/45-ATS105-SIDECAR-LIFECYCLE.md` 与 `docs/evidence/ATS-105/`。

> W3/ATS-110：运行时硬编码清单 8→6——原 CSP `connect-src` 字面量改为跟随实际端口的动态模板（位置见第 2 条），工作台页脚 `LOCAL RUNNER · 127.0.0.1:` 的端口字面量改为从 `/api/health` 的 `port` 字段动态显示（`apps/studio/app/page.tsx`，取不到时只显示主机不猜端口）。端口冲突时 Bridge 安全回退随机端口并经握手文件/stdout/HTTP 三通道发布实际端口（不含 token）。见 `docs/53-ATS110-SESSION-HARDENING.md` 与 `docs/evidence/ATS-110/`。

### 3.2 错误码实测映射

设计文档 `docs/04-DETAILED-DESIGN.md` §7 与实测一致的部分：`INVALID_PROJECT_PATH`(400)、`PROJECT_PACKAGE_JSON_REQUIRED`(400)、`PROJECT_ALREADY_REGISTERED`(409)、`INVALID_SOURCE_FILE`(400)、`PATH_OUTSIDE_PROJECT`(400)、`STALE_EDIT_CONFLICT`(409)、`PAYLOAD_TOO_LARGE`(400)、`INVALID_SESSION`(401)、`ORIGIN_NOT_ALLOWED`(403)、`INVALID_HOST`(403)、`RUN_NOT_FOUND`(404)、`NOT_FOUND`(404)。

**Agent 契约错误码（ATS-401）**：`server/index.mjs:2680` 把 `AGENT_*` 前缀的错误统一映射为 **400**（请求不满足契约属于客户端错误），并把错误码与 `details` 原样返回给调用方；调用方按 `err.code` 分支，不解析消息文本。**这个映射的作用域仅限 `AGENT_*`**——其它错误保持 ATS-401 之前的行为不变。25 个错误码的完整清单见 `docs/17-AGENT-CONTRACT.md` §4.3。实测覆盖：`AGENT_CAPABILITY_FORBIDDEN`、`AGENT_BUDGET_REQUIRED`、`AGENT_PROVENANCE_REQUIRED`、`AGENT_SCOPE_ESCAPE`（见 `docs/evidence/ATS-401/01-node-test.log`）。
**实测与设计不符（缺陷）**：

| 场景 | 实测 | 设计预期 | 问题 | 归属 |
|---|---|---|---|---|
| 目标不是目录（`NOT_A_DIRECTORY`） | **500** | 400 | 归类错误 | ATS-112 |
| 停止非活动 Run（`RUN_NOT_ACTIVE`） | **500** | 设计文档 §7 错误码表未收录此码 | 归类错误；此码与 B-03 相交（见下方归属说明） | ATS-112 |
| 登记不存在的路径 | **500** + `ENOENT: ... lstat 'D:\definitely'` | 400 | **泄漏宿主绝对路径** | ATS-112 |
| 下载不存在的附件 | **500** + 泄漏 `ATS_DATA_DIR` 绝对路径 | 404 | **泄漏宿主绝对路径** | ATS-112 |

> **归属说明**：以上 4 项的**根因位置是 `server/index.mjs:2748` 的统一错误状态映射**——修复前该处用正则匹配错误消息，未命中即返回 500；`server/index.mjs:2749` 随即把 `e.message` 原样回显。因此既造成**归类错误**，也造成**宿主绝对路径泄漏**。其中 `NOT_A_DIRECTORY` 由 `server/core.mjs:877` 抛出，`RUN_NOT_ACTIVE` 由 `server/execution/cancel.mjs:201` 的 `planStop()` 判定（`cancelRun()` 据此抛出）。
> **归属**：全部 4 项均为 **ATS-112**（错误归类与路径泄漏）。**ATS-112 已修复**：四个错误按码归类，回显前统一脱敏绝对路径，源码保存改为 rename 原子提交。仅 `RUN_NOT_ACTIVE` 与 **B-03** 相交——B-03 的自愈路径缺失原在启动恢复集合（遗漏 `cancelling`），恢复判定现已形式化为 `server/execution/recovery.mjs:46`（RECOVERY_SET 显式包含 `cancelling`；ATS-108），二者是**两处不同的缺陷**，不可视为同一处状态机缺口。
> 本基线的阻断项只有 B-01/B-02/B-03 三项（§4），**不存在编号 B-04**。
## 4. 阻断项（3 项）

> 阻断定义：不解决则 S1 阶段门禁（ATS-116）不能放行，或 v0.1.1 不能对外声明能力。
> 每项缺陷均给出**仓库内可重跑的复现脚本**（`tools/ats101-probes/`）与实际输出。

### B-01（严重 / P0）Playwright CLI 参数向量含不存在的选项，真实浏览器执行 100% 失败

> **状态（截至 ATS-107 交付）**：B-01 的**代码缺陷已由 ATS-106 修复**（`docs/26-RUNNER-PREFLIGHT.md`），本节以下的分析保留为**缺陷成因与复现方式的记录**。修复后**真实浏览器 PASS/FAIL 已由 ATS-107 通过产品源码验证**（真实 Chromium 上 1 PASS 1 FAIL，逐条判定、计数器与错误信息均与独立的 Playwright CLI 直跑一致——该一致性以**两边都用默认的浏览器安装位置**为前提，Bridge 的 runner 环境是封闭的，宿主的 `PLAYWRIGHT_BROWSERS_PATH` 不会传给它；详见 `docs/31-REAL-BROWSER-FIXTURE.md`、`docs/evidence/ATS-107/`）。**CANCEL 语义仍未验证**（B-03 未修）。

- **位置**：`server/core.mjs:1579` `safeRunArgs()`
- **现状**：传入 `--screenshot only-on-failure --video retain-on-failure`。但 `playwright test` CLI **没有** `--screenshot` 与 `--video` 选项（截图/视频是 `playwright.config.ts` 的 `use` 选项，不是 CLI 选项）。实测 `playwright test --help` 输出中无此二者。
- **复现脚本**：`tools/ats101-probes/scenario-a-b01-cli-args.mjs`（**产品源码未修改**，用真实 `@playwright/test` + 真实 Chromium）
  ```
  $ node tools/ats101-probes/scenario-a-b01-cli-args.mjs
  ```
- **实测证据**（场景 A）——经 Bridge 启动真实 Playwright 项目：
  ```
  status      = failed
  exitCode    = 1
  summary     = null
  artifacts   = []
  artifacts n = 0
  stdout tail : error: unknown option '--screenshot'
  events      = ["run.queued#1","run.started#2","run.finished#3"]
  ```
  即：CLI 参数解析阶段即退出，**从未启动浏览器**，无 summary、无任何证据归档。
- **对照实验（场景 B）**：`tools/ats101-probes/scenario-b-b01-control.mjs`。**仅从参数向量中删除 `--screenshot`/`--video`（不改其他任何代码），且只作用于沙箱副本——产品源码未改**，同一真实项目：
  ```
  summary: total=2 passed=1 failed=1 skipped=0 flaky=0
  artifacts 数量 = 31   (夹具 use:{screenshot,video} 已配置)
  产出 report.json / html/index.html / html/trace/** / results/**/trace.zip
        / results/**/test-failed-1.png / results/**/video.webm
  ```
  证明阻塞点唯一，且 `parseReport()` 能正确解析真实 Playwright report.json。
- **png/webm 的来源**：场景 B 的 png/webm **来自夹具自身的 `playwright.config.ts` 的 `use:{screenshot,video}` 配置，不是 Bridge 产出的**。同一脚本用不含该配置的夹具复跑：
  ```
  artifacts 数量 = 27   (夹具 use 无 screenshot/video)
  png present = false | webm present = false | report.json present = true
  ```
  即：**Bridge 当前不注入 screenshot/video 策略，产物完全取决于被测项目自己的配置。**
- **影响**：ST-008/009/010/011/012/017/024 及 ATS-107/108/109/114 全部阻断；FR-009/011/014 的真实链路未成立（§2.2）。
- **修复方向**（不在本任务范围内，属 ATS-106/107）：
  1. 从 `safeRunArgs()` 移除 `--screenshot`/`--video`（这两个选项不存在，必须移除）；
  2. **但仅删除这两个选项会导致项目未自行配置 `use.screenshot`/`use.video` 时丢失截图与视频**——这正是 FR-014「尽力启用原生 reporter/trace/screenshot/video」的诉求。因此需**向目标项目的 `playwright.config.ts` 注入** `use.screenshot`/`use.video`（或等价地以受控方式覆盖 `use` 块），而不是依赖项目自身配置；
  3. 以**真实 Playwright CLI** 做参数契约测试，防止再次漂移（现有 mock CLI 接受任意参数，正是它掩盖了 B-01）。

### B-02（严重 / P0）Tauri Windows 编译失败——四个已定位成因，且成因清单尚未穷尽

- **位置**：`src-tauri/`
- **Cargo/Rust 实测已安装**（cargo 1.99.1、rustc 1.99.1、两个 toolchain：msvc 与 gnu），只是不在 PATH，须用 `~/.cargo/bin/cargo.exe` 全路径调用。
- **复现脚本**：`tools/ats101-probes/collect-build-constraints.sh`、`tools/ats101-probes/collect-b02-diagnosis.sh`、`tools/ats101-probes/collect-b02-gnu-diagnosis.sh`、`tools/ats101-probes/collect-b02-icon.sh`、`tools/ats101-probes/collect-b02-build-link.sh`
- **依赖解析本身正常**：`cargo generate-lockfile` 成功锁定 406 个包（tauri 2.12.5）；crates.io 可达。

**成因 1 —— msvc 链缺 MSVC C++ 构建工具（环境问题）**

```
$ cargo check --message-format short        # src-tauri, 默认 msvc toolchain
error: linking with `link.exe` failed: exit code: 1
note: `link.exe` returned an unexpected error
note: in the Visual Studio installer, ensure the "C++ build tools" workload is selected
error: could not compile `serde` (build script) due to 1 previous error   (共 17 处同类 error)
CARGO_CHECK_EXIT=101
```

- **根因（已确认）**：`vswhere -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64` **无输出** → 该工作负载未安装。VS 18 Community 本体存在，但 `VC/Tools/MSVC` 目录不存在，即无 C/C++ 编译器与链接器。WebView2 Runtime 149.0.4022.98 已安装，但无用例因编译失败而启动。
- **执行 shell 影响错误文本（观察项）**：报错文本随执行 shell 不同，但**根因判定一致（MSVC 未安装）**：
  - Git Bash（MSYS）：`link.exe` 解析到 `/usr/bin/link.exe`（GNU coreutils 的 `link`，非 MSVC 链接器），报 `` `link.exe` returned an unexpected error ``；
  - PowerShell（PATH 中无 Git `usr/bin`）：报 `error: linker `link.exe` not found` / `note: the msvc targets depend on the msvc linker but `link.exe` was not found`。
  两种 shell 的实际输出见 `docs/evidence/ATS-101/03-build-constraints.log`。

**成因 2 —— 仓库缺少 Windows 资源文件 `src-tauri/icons/icon.ico`（仓库内容缺陷，与工具链无关）**

- `tauri-build` 对**任何 windows target triple**（与 `bundle.active` 无关）都要生成 Windows Resource，
  其图标路径解析规则是：`bundle.icon` 中第一个以 `.ico` 结尾的条目，否则回退到 `icons/icon.ico`
  （tauri-build 2.7.4 `src/lib.rs`）。
- 本仓库 `src-tauri/icons/` 只有 **3 个 PNG**（`32x32.png` / `128x128.png` / `256x256.png`），
  `tauri.conf.json` 的 `bundle.icon` **未列出任何 `.ico`** → 回退到 `icons/icon.ico`，
  而**该文件在仓库中不存在**（`git ls-files src-tauri/icons/` 只有 3 个 PNG；全仓无任何 `.ico`）。
- 实测报错：
  ```
  `...\src-tauri\icons/icon.ico` not found; required for generating a Windows Resource file during tauri-build
  ```
- **这是仓库内容缺陷，不是环境问题**：全新 clone 永远无法满足，**仅安装 MSVC 工作负载并不能修复它**。
- **实测验证**：临时生成一个合法 `.ico` 后，构建**越过该步骤**（见下方成因 4 的同一条命令序列）。

**成因 3 —— gnu 链失败（与 msvc 链成因不同，单独诊断）**

```
$ cargo +stable-x86_64-pc-windows-gnu check --message-format short
error: linking with `x86_64-w64-mingw32-gcc` failed: exit code: 1
note: lld: error: unable to find library -lgcc_eh
      lld: error: unable to find library -lgcc
      clang-23: error: linker command failed with exit code 1
GNU_CHECK_EXIT=101
```

- **诊断**：PATH 上的 `x86_64-w64-mingw32-gcc` 来自 WinGet **LLVM-MinGW UCRT 20260908**（`clang version 23.1.1`），
  该发行版**不附带 `libgcc`/`libgcc_eh`**，也没有 MinGW C 运行时（`crt2.o`/`crtbegin.o`）；
  而 rustup 自带的 gnu toolchain 只提供 `libgcc*.a`（无 C 运行时），MSYS2 的 MinGW GCC 16.1.0 则**两者齐备**。
  即失败源于**编译器与运行时库不匹配**，与 MSVC 工作负载缺失、与 `.ico` 缺失都是**不同**的成因。

**成因 4 —— gnu 链 cdylib 导出序号超出 PE 上限（产物缺陷，与成因 1~3 各自独立）**

**实测：`cargo check` 通过，但 `cargo build` 在最终链接时仍失败**

用 MSYS2 的 MinGW GCC（自带完整运行时）+ 临时生成一个合法 `.ico` 后（探针输出见 `docs/evidence/ATS-101/03-build-constraints.log` §3.10）：

```
--- 2. cargo check (type check + metadata, NO final link) ---
    Finished `dev` profile [unoptimized + debuginfo] target(s) in 1m 34s
GNU_CHECK_EXIT=0

--- 3. cargo build (performs the FINAL LINK of the cdylib) ---
error: linking with `x86_64-w64-mingw32-gcc` failed: exit code: 1
  = note: C:/msys64/mingw64/bin/../lib/gcc/x86_64-w64-mingw32/16.1.0/../../../../x86_64-w64-mingw32/bin/ld.exe: error: export ordinal too large: 90774
          collect2.exe: error: ld returned 1 exit status
error: could not compile `ai-test-studio` (lib) due to 1 previous error
GNU_BUILD_EXIT=101
```

- **复现脚本**：`tools/ats101-probes/collect-b02-build-link.sh`（同一条命令序列下 `cargo check` 与 `cargo build` 的对照）
- **链接器原文取自该脚本自身的输出**：脚本把 `cargo build` 的完整输出落盘后 grep 判定，**不使用 `--message-format short`**——short 格式会丢掉 rustc 的 `= note:` 子诊断，而链接器原文正是在 note 里，short 格式下该脚本永远打印不出 `export ordinal too large`。
- **判定依据是链接器标记字符串本身，不是仅比较退出码**：脚本以 `export ordinal too large` 为判据，因此能把「导出序号超限」与其他链接失败区分开。判定用**两个独立信号**——**退出码**说明 cargo 是否产出过构建结果，**build 日志**说明那是哪一种失败。判定段区分**五类判定形态**（数的是**判定形态**，不是桩模式个数）：
  1. **成因 4**：build 退出码 **101**、日志含该标记 → `CAUSE 4 REPRODUCED`；
  2. **其他链接错误**：build 退出码 **101**、日志含 rustc 的链接失败标头 `linking with` 但无该标记 → 「链接器已到达，但失败原因不是成因 4」；
  3. **链接前失败**：build 退出码 **101**、日志**不含** `linking with` 标头 → 「cargo 在调用链接器之前就失败了（链接前失败），本次未评估成因 4」；**101 是 cargo 的通用失败码**，日志无 `linking with` 标头只说明失败发生在链接器被调用之前——成因可能是编译错误、rustc 崩溃，也可能是 cargo 自身的错误（manifest 解析、依赖解析），须按日志原文归类；
  4. **cargo 无法启动**：shell 退出码 **126/127**（文件不存在、不可执行，或解释器缺失导致启动失败）→ 「探针未真正调用 cargo，这是探针配置问题，不是编译错误、rustc 崩溃或链接失败」；
  5. **cargo/工具链未正常运行**：其他非 0 退出码（如 1、2；工具链未安装、日志目录不可写等）→ 「cargo/工具链未正常运行（exit N），本次无构建判定」，**不报**编译错误或 rustc 崩溃。
  **只有退出码 101 才允许被判成构建失败**——**101 是 cargo 的通用失败码，不是「构建失败码」**：日志无 `linking with` 标头时，表示 cargo 在调用链接器之前就失败了；成因可能是编译错误、rustc 崩溃，也可能是 cargo 自身的错误（manifest 解析、依赖解析），须按日志原文归类。126/127 是 shell 的退出码而非 cargo 的，其他非 0 码说明 cargo 根本没跑到构建结果；把它们报成编译失败会让真实原因被误判。反过来，编译失败、链接失败、manifest 解析失败与依赖解析失败的 cargo 退出码都是 101，仅凭退出码无法分辨；把编译失败报成「另一种链接失败」会让回归时的真实编译错误被误判——所以退出码与日志两个信号缺一不可。
  **成因 4 的判定只来自 build 步骤**：`cargo check` 非 0 退出时，判定段只陈述 check 失败本身，不对成因 4 下结论——因此 check 失败与 build 的判定不会互相矛盾（`check-fails-ordinal` 形态即覆盖该组合）。
  **桩 cargo 实际能复现的只是前 3 类判定形态**（成因 4 / 其他链接错误 / 链接前失败）及其与 check 失败的组合——**第 4 类「cargo 无法启动」无法由桩产生**（桩一旦被调用，cargo 就已经启动了），该类用**不存在或不可执行的 `ATS_PROBE_CARGO` 路径**复现（如 `ATS_PROBE_CARGO=tools/ats101-probes/nope.sh` → 127、`ATS_PROBE_CARGO=README.md` → 126）；第 5 类由真实 cargo 的非 101 非 0 退出码产生。桩模式共 **7 个**（`ordinal` / `other-link` / `compile-error` / `check-fails` / `check-fails-ordinal` / `rustc-crash` / `ok`），**桩模式个数与判定形态个数不是一回事**。
- **本项的准确口径**：`cargo check` 只做类型检查与元数据生成，**不链接最终产物**；因此 `cargo check` 退出码 0 **不能证明该 crate 可以链接**，也**不能证明「Rust 源码本身没有问题」**。
- **成因 4**：`src-tauri/Cargo.toml:21` 声明 `crate-type = ["staticlib","cdylib","rlib"]`，cdylib 产物的导出符号数超过 PE 格式的导出序号上限 65535，链接器报 `export ordinal too large: 90774`。
- **成因清单状态**：已定位成因 (1) msvc 链缺 MSVC C++ 工作负载、(2) 仓库缺 `icons/icon.ico`、(3) gnu 链编译器/运行时不匹配、(4) gnu 链 cdylib 导出序号超限。
  **该清单不视为穷尽**：msvc 链的**最终链接**在本机无法验证（无 MSVC 工具链），msvc 链 `cargo build` 通过之前不能断言「修完这 4 项即可出包」。
- **注意**：该 `.ico` 仅为本次探针的构建产物，**只删除本次运行自己生成的那一个**；若 `.ico` 预先存在（例如 ATS-104 把它补进仓库之后），脚本保留它并在输出中注明，不会删除受版本控制的产品资产。是否补入图标属 ATS-104 的范围。

- **影响**：ATS-104/105、ST-022、FR-020 的桌面侧不能验证。
- **修复方向**（属 ATS-104 / ATS-102）：
  1. 安装 VS「使用 C++ 的桌面开发」工作负载并固定工具链版本；CI 需显式声明 Windows 构建镜像含 MSVC C++ 工具链；
  2. **补入 `src-tauri/icons/icon.ico`（或让 `bundle.icon` 列出 `.ico` 条目）** —— 否则全新 clone 永远构建失败；
  3. gnu 链非 Tauri Windows 的目标工具链，修复优先级低于 msvc 链；
  4. **验收必须以 `cargo build`（含最终链接）为准，不能以 `cargo check` 为准**；若 msvc 链同样暴露 cdylib 导出序号问题，需调整 `crate-type`（如仅保留 `staticlib`+`rlib`）或裁剪导出符号。
  > 以上是**已知的必要条件**，不是**充分条件**：成因清单尚未穷尽（§4 B-02）。

**ATS-104 的实测结论（gnu 链，Windows 11 实机）**

ATS-104 在本机用 **gnu 链**（`stable-x86_64-pc-windows-gnu` + MSYS2 的 MinGW GCC 16.1.0）把上述成因 2 与成因 4 修掉，并把成因 1 的**替代路径**走通：

| 成因 | 处理 | 结果 |
|---|---|---|
| (2) 仓库缺 `icons/icon.ico` | 把 `src-tauri/icons/icon.ico` **补进仓库**（由 `256x256.png` 转出的多尺寸 PE 图标） | `tauri-build` 的 Windows 资源编译通过 |
| (4) cdylib 导出序号超限 | `src-tauri/Cargo.toml` 的 `crate-type` 去掉 `cdylib`，只留 `staticlib` + `rlib` | 最终链接通过，产出 `ai-test-studio.exe` |
| (1) msvc 链缺 MSVC 工作负载 | **未修复（本机装不了）**，改走 gnu 链 | gnu 链 `cargo build` 退出码 0 |
| (3) gnu 链编译器/运行时不匹配 | PATH 上把 MSYS2 的 `x86_64-w64-mingw32-gcc` 排在 LLVM-MinGW 之前 | 链接期不再报 `-lgcc_eh` 缺失 |

**实测数字**：`cargo build` 退出码 0；`cargo tauri dev` 起桌面壳，窗口标题 `AI Test Studio` 约 7~14 秒出现；壳拉起的 Bridge 在回环端口应答 `GET /api/health` → 200；向主窗口发 `WM_CLOSE`（与用户点 X 同一条路径）后，**壳进程已退出、可见窗口数为 0、进程树中无残留成员、端口 3~4 毫秒内可重新绑定**。

**另有一个与编译无关的运行期缺陷（B-02 之外的第五项，ATS-104 实测发现并修复）**：壳原先只在 `Drop` 里杀 Bridge 子进程，而 **Windows 的窗口事件循环以 `std::process::exit` 收尾**（`tao-0.37.2` 的 `platform_impl/windows/event_loop.rs`），该路径**不运行任何析构函数**——于是「Drop 会杀子进程」是对代码的声明，不是对机器的观察：实测关窗后 `node` 子进程存活、端口仍被占。修法是在 Tauri 的 `RunEvent::Exit`（窗口事件循环销毁前投递）里显式结束并等待 Bridge 子进程。

**边界（本机未能验证的部分）**：msvc 链的**最终链接**仍未在本机验证（本机无 MSVC C++ 构建工具工作负载），因此 **B-02 的成因清单在 msvc 链 `cargo build` 通过之前仍不视为穷尽**；上表的结论建立在 gnu 链实机结果上。macOS/Linux 的桌面壳亦未实测。

**证据**：`docs/evidence/ATS-104/`（构建日志、ST-022 探针输出、负控）；复现脚本 `tools/ats104-probes/collect-evidence.sh`，探针 `tools/ats104-probes/st-ats104.mjs`。

### B-03（严重 / P0）重启后 Run 卡在 `cancelling`，永久占用同项目运行锁且 API 无法解除

- **位置**：`server/execution/recovery.mjs:46`（启动恢复判定，ATS-108 形式化；原内联于 server/index.mjs）、`server/index.mjs:1575-1593`（`cancelRun`）、`server/index.mjs:1962`（并发判定）
- **根因（历史）**：启动恢复只把 `queued`/`running` 标记为 `interrupted`，**遗漏 `cancelling`**（判定现位于 `server/execution/recovery.mjs:46`：`RECOVERY_SET` 显式包含 `cancelling`）。而 `cancelRun()` 在找不到活动 job 时抛 `RUN_NOT_ACTIVE`，因此这条 Run 既不会被恢复，也无法通过 `/stop` 解除。
- **复现脚本**：`tools/ats101-probes/scenario-c-b03-cancelling-lock.mjs`，三种方式独立复现：  - **C1 自然竞态（产品源码未修改）**：启动真实 Run → `POST /stop` 返回 200 `{"status":"cancelling"}` → `taskkill /F` 硬杀 Bridge（取消流程来不及完成）→ 重启；
  - **C2 自然竞态（活着的 Playwright 子进程）**：在 **B-01 已修复的沙箱副本**上跑同一次竞态，此时子进程是一个真实的 Playwright 慢用例；
  - **C3 预置持久化状态**：直接写入 `state.json`，其中 run 的 `status` 已是 `cancelling`（**该场景为预置状态，非自然产生**，日志中已注明）。
- **实测证据**（三种方式结论一致）：
  ```
  after restart, run status  = cancelling   (期望 interrupted)
  POST /run on same project -> 409 {"error":"PROJECT_ALREADY_RUNNING"}
  POST /stop on stuck run   -> 500 {"error":"RUN_NOT_ACTIVE"}
  ```
- **影响**：一次「请求停止后进程被强杀」的异常即可使该项目的运行功能**永久不可用**（无自愈路径）；ATS-108（取消/超时/子进程树回收与重启 ST）、ATS-112、NFR-008、FR-011、ST-010、ST-017 直接阻断。
- **与 B-01 的耦合（重要）**：**当前产品源码下 B-03 即可触发**——只要 `POST /stop` 落在 CLI 因参数错误退出之前的短窗口内（探针 C1 即在**未修改的产品源码**上连续 3 次复现，3/3 命中）。B-01 修复后，子进程变成一个真实的 Playwright 运行，**该窗口扩大到整个运行期**（探针 C2，此时子进程是真实的 Playwright 慢用例）。因此 **B-01 与 B-03 的修复与回归必须同批处理**，不得只修其一。
- **修复方向**（属 ATS-108/112）：启动恢复的状态集合补齐 `cancelling`；`/stop` 对已终结 Run 应幂等返回终态而非 500；同项目运行锁改为以「活动 job 存在性」而非「历史记录状态」判定。
- **现状**：上列**前两点**已实现——启动恢复的状态集合已补齐 `cancelling`，`cancelRun()` 对没有活动 job 的在飞 Run 会写下 `run.interrupted` 并让它进入终态，而已终结的 Run 仍返回 `RUN_NOT_ACTIVE`（该码的**归类**归 ATS-112，本缺陷不涉及）。回归用例 `IT-EXE-011`（`cancelling` 的 run 恢复为 `interrupted`，且项目可再次运行）与复核探针 `bridge-e2e` 的 E3 守这条修复。同项目运行锁的判定**未改**（仍按历史记录状态判定），但恢复路径已保证卡住的 run 会变成终态，因此不再永久占用锁。**第三点（`/stop` 对已终结 Run 的幂等语义）仍未实现**，归 ATS-112。**ATS-108 形式化（W3）**：恢复判定移入 `server/execution/recovery.mjs`（RECOVERY_SET 含 cancelling，幂等恢复），停止决策与杀树移入 `server/execution/cancel.mjs`（`planStop`：终态 refuse / 无 job 在飞 release / cancelling reinforce 不写重复事件；`createTreeKiller` 对每个 spawn 挂 error 监听，taskkill ENOENT 不再崩溃，降级只杀直接子进程并如实报 degraded——真浏览器孤儿项环境阻断未验证，见 `docs/evidence/ATS-108/`）。
## 5. 构建约束清单（实测）

### 5.1 Node Bridge

- 运行时：Node ≥ 22（`package.json` `engines`）。实测 Node v24.19.0 / npm 12.2.0 全绿通过。
- **lockfile 已补齐（ATS-102 交付，`docs/17-BUILD-CI.md`）**：根与 `apps/studio` 各有 `package-lock.json`（lockfileVersion 3），`resolved` 指向 `registry.npmjs.org`，含 integrity 哈希。实测两个独立克隆各跑 `npm ci`，安装树 sha256 一致。
- **CI 配置已补齐（ATS-102 交付）**：`.github/workflows/ats-102-build.yml`（3 个 job：node-tests / web-build / dependency-manifest），可用 `node tools/ci_build_gate.mjs` 本地逐步复现。**该 workflow 未在真实 runner 上跑过**（远端 `main` 仅有 LICENSE，本分支未推送），详见 `docs/17-BUILD-CI.md` §1 与 §7。
- 根包无第三方运行时依赖，测试全部用 Node 内置 `node:test`。

### 5.2 Next.js 16 静态导出

- **本次实测构建成功**：`npm install` 55 包 46s；`next build`（Next.js 16.4.4, Turbopack）编译 1485ms、TypeScript 2.2s、静态页 3/3；产物 `apps/studio/out/{index.html,404.html,_next/**}`。npm registry 本次可达。
- 实测该产物可由 Bridge 直接伺服：`GET /` 与 `GET /index.html` 返回 200 且为 Next 导出 HTML；`/fallback.html` 返回便携 UI。
- **构建副作用（已在 ATS-102 交付中处理）**：`next build` 会改写两个受版本控制的文件——
  - `apps/studio/next-env.d.ts`：追加 `./.next/types/routes.d.ts` 等 import（+5 行）
  - `apps/studio/tsconfig.json`：由单行 JSON 重排为多行，并追加 `.next/dev/types/**/*.ts`
  → ATS-102 已把改写后的内容**提交进版本控制**并实测该副作用**幂等**（连续两次构建后两文件 sha256 不变），因此构建后工作区不再变 dirty，CI 无需「允许变更清单」，只保留一步 diff 报告（不阻断）。详见 `docs/17-BUILD-CI.md` §6.2。
- `next.config.mjs` 为 `output:'export'`，无 SSR、无 API Routes；`trailingSlash:true`。
  - ATS-102 新增了 `turbopack.root: import.meta.dirname`：加入第二个 lockfile 后 Next 会推断错 workspace root 并告警，固定该项后告警消失。
- **ATS-103 已实测静态导出与 Bridge 的接口面接缝**（`docs/22-FRONTEND-EXPORT.md`）：`next build` 成功产出 `apps/studio/out`；导出目录**不含任何服务端路由产物**，因此「API 代理」在 `output:'export'` 下的真实形态是**导出页 → `127.0.0.1:4577` 的跨源直连**（基址由 `apps/studio/lib/api.ts` 在运行时按端口解析，构建期不烘焙）。实测 Bridge 能在 `/` 提供该导出并带允许 API 源的 CSP，会话/项目/运行三类操作全部成功，真实运行为 1 PASS / 1 FAIL 共 2 例、采集 27 个产物。**`apps/studio/**` 零改动**——既有配置已满足该完成定义。**`server/index.mjs` 有一处改动**：CORS 段补回 `Access-Control-Allow-Origin`——缺这个头时浏览器会拦掉全部跨源响应，白名单内的客户端一个 API 回答都读不到；该缺陷由 ATS-103 的跨源负控探针抓出，回归用例 `IT-SEC-002B` 断言白名单内的 Origin 被原样回显。

### 5.3 Tauri 2 / Rust

- 依赖解析**可行**：`cargo generate-lockfile` 成功锁定 406 个包（tauri 2.12.5）；crates.io 可达。
- **编译不可行**：见 §4 B-02。cargo 不在 PATH，须用全路径调用。msvc 链根因为缺 MSVC C++ 工作负载（最终链接本机无法验证）；gnu 链根因为编译器与运行时库不匹配，且在 `.ico` 补齐后 `cargo build` 仍在链接 cdylib 时因导出序号超限而失败。
- **仓库缺 Windows 资源文件**：`src-tauri/icons/` 只有 3 个 PNG，**无 `icon.ico`**，而 `tauri-build` 对任何 windows target 都会回退到 `icons/icon.ico` → 全新 clone 必然构建失败（§4 B-02 成因 2）。
- `tauri.conf.json`：`beforeDevCommand` = `npm --prefix apps/studio run dev`（3000 端口），`devUrl` = `http://localhost:3000`，`frontendDist` = `../apps/studio/out`，`bundle.active=false`（不产出安装包）。
- `src-tauri/src/lib.rs` 以 `Command::new("node")` 拉起 `../server/index.mjs`；**要求 PATH 中有 node**。原 `spawn().ok()` 静默吞错已由 **ATS-105 修复**：spawn 失败显式诊断并落日志、端口冲突结构化报错与恢复指引、退出回收（正常 `RunEvent::Exit` + Job Object 强杀兜底 + 父死看门狗）；壳不再硬编码 `ATS_PORT`，默认端口由 Bridge 自身派生。GUI 整壳运行时回收已实测（见 `docs/evidence/ATS-105/`）。
- `src-tauri/Cargo.lock` 当前**不在版本控制中**。

### 5.4 Playwright / 浏览器

- `@playwright/test` 1.64.1 可从 npm 安装（registry 本次可达）。
- 本地浏览器缓存 revision 与 1.64.1 需求**完全一致**：chromium-1248、chromium_headless_shell-1248、firefox-1555、webkit-2370、ffmpeg-1013。
- 实测真实 Chromium 可启动并产出 trace/截图/视频（见 §4 B-01 场景 B）。
- 结论：**真实浏览器 ST 的环境障碍已解除**，剩余障碍是 B-01 的代码缺陷。

## 6. ADR（基线冻结决策）

| ADR | 决策 | 状态 | 理由 |
|---|---|---|---|
| ADR-001 | Git 仓库是 test script 的唯一权威定义，平台只建衍生索引与运行记录 | ACCEPTED（延续） | 避免双份脚本冲突 |
| ADR-002 | v0.1 只交付 Playwright Runner；WDIO 为 P1 Adapter | PARTIAL（延续） | 不重写驱动 |
| ADR-003 | v0.1 代码视图可写、流程视图只读；AST 受控反写为 P1 | PARTIAL（延续） | 任意 TS 无可逆 DSL |
| ADR-004 | 事件追加不覆盖；每次运行保留 commit/manifest/SHA-256 | PARTIAL（延续） | 证据可追溯 |
| ADR-005 | HTTP 仅 loopback + Origin allowlist + token；仅可信仓库；不声称容器级安全 | IMPLEMENTED with limitations | 边界行为与设计一致 |
| ADR-006 | AI 只产出候选 Patch，未经审阅不得落 Git commit 或改期望值 | DESIGNED（P1） | 防假阳性掩盖缺陷 |
| ADR-007 | Next 静态导出 + Tauri 2 壳；便携 HTML 为零依赖回退 | **PARTIAL**：Next 构建已验证；Tauri 受 B-02 阻断 | 两种 UI 形态并存，互为回退 |
| ADR-008 | 自研代码 MIT；第三方依赖分别审查 | ACCEPTED（延续） | 许可边界需逐项核对 |
| **ADR-009** | **「实机能力未验证」不等于「环境不可用」：构建与浏览器环境障碍必须与代码缺陷分开记录** | **ACCEPTED** | 若不分离，真实代码缺陷会被误记为环境问题而长期挂起 |
| **ADR-010** | **Runner 的 CLI 参数向量必须有真实 CLI 契约测试，不得仅用测试双桩验证** | **ACCEPTED** | 接受任意参数的测试双桩无法发现参数不存在 |
| **ADR-011** | **持久化状态机的恢复集合必须与运行态集合对齐；终态操作须幂等** | **ACCEPTED** | 遗漏一个中间态即可造成不可自愈的锁死 |
| **ADR-012** | **v0.1.1 门禁放行前，B-01/B-02/B-03 必须全部关闭且有真实机器证据** | **ACCEPTED** | 三项均为 S1 阶段门禁的前置条件 |
| **ADR-013** | **文档中的「接口/构建约束清单」必须可机读校验，清单与源码不一致即视为缺陷** | **ACCEPTED** | 人工维护的清单必然随源码漂移；改端口漏改一处即静默失效 |
| **ADR-014** | **构建验收以产物链接完成为准：`cargo check` 通过不得作为「可构建」的证据** | **ACCEPTED** | 类型检查不链接最终产物，链接期缺陷（导出序号超限）只在 `cargo build` 暴露 |

## 7. 未验证项声明（PENDING ≠ PASS）

以下项目**未执行或未完成**，不得计入通过：

1. **24 项 ST 全部未执行**（ST-001~024），原因：ST-001~024 需要真实 UI/浏览器/Windows/Tauri 环境，其中依赖真实运行结果的部分被 B-01 阻断，Tauri 部分被 B-02 阻断。
2. **真实浏览器 CANCEL 未通过产品源码验证**。**PASS/FAIL 已由 ATS-107 通过产品源码验证**（真实 Chromium 上 1 PASS 1 FAIL，逐条判定、计数器与错误信息均与独立的 Playwright CLI 直跑一致——该一致性以**两边都用默认的浏览器安装位置**为前提，Bridge 的 runner 环境是封闭的，宿主的 `PLAYWRIGHT_BROWSERS_PATH` 不会传给它；详见 `docs/31-REAL-BROWSER-FIXTURE.md` 与 `docs/evidence/ATS-107/`）；**CANCEL 语义仍未验证**——B-03（停止语义卡死）与 B-01 的耦合要求二者同批修复与回归（§4 B-03），本票未触及。ATS-107 只覆盖两条离线用例，真实站点的联网用例、可中断长用例（ST-010）与多次重复执行（ST-012）仍未实测。
3. **Tauri Windows 构建未验证**（B-02）。msvc 链的**最终链接**（`cargo build`）本机无法验证；gnu 链的 `cargo build` 在 `.ico` 补齐后仍因 cdylib 导出序号超限而失败。**B-02 的成因清单在 msvc 链 `cargo build` 通过之前不视为穷尽**。
4. **macOS/Linux 便携 UI 未验证**（仅 Windows 11 实测）。
5. **性能指标未实测**（NFR-006：500 用例 3 秒目标无基线）。
6. **依赖 SPDX/SBOM 未生成**（NFR-012 未完成）。**ATS-102 进展**：依赖清单已生成（`docs/dependencies/dependency-manifest.{json,md}`，88 个依赖的许可/版本/integrity 全部齐备），但 ①**完整 SPDX SBOM 未生成**（多数包未发布 `sbomId`），②**分发审计结论未出**，③16 个需复核依赖（15 weak copyleft + 1 attribution）的法律结论未出 → NFR-012 **仍为未完成**。
7. **多实例并发写 state 未验证**（JSON 原子写已实现，单写锁未实现）。
8. **证据保留期与脱敏未实现**（Trace/视频含 PII 风险未闭环）。
9. **静态导出未在 macOS/Linux、未在真实 Tauri 壳内实测**（ATS-103 交付，详见 `docs/22-FRONTEND-EXPORT.md` §6）。ATS-103 只验证了**产物与 HTTP 层 API 契约**，未在真实浏览器里人工评测 UI 可用性、无障碍与键盘（属 ATS-111），也未跑仓库的 8 步构建门禁（本机 Node/npm 版本与门禁固定值不符）。
10. **运行记录的证据链存在一条已确认缺陷**（ATS-103 交付时发现）：引擎进程异常死亡时，Bridge 会把 run 标成终态 `failed` 却没有 summary、也没有任何可诊断的 `error`（真实原因只存在于被截断的 `run.log` 里）。这不是前端缺陷，属 ATS-108 / ATS-112 的范围，ATS-103 只如实记录未修复。

## 8. 对 WBS 的影响与建议

- **ATS-101 本身**：基线冻结与 ADR 已交付（本文 + `docs/evidence/ATS-101/` 4 份执行日志 + `tools/ats101-probes/` 可重跑复现脚本 + WBS 状态同步）。
- **建议调整 WBS 归属**：
  - B-01 → **ATS-106**（Playwright CLI 环境检测与参数安全基线）应升级为 P0 关键阻断，并新增「真实 CLI 参数契约测试」验收项；执行类任务的 ATS-107 须在其后进行。
  - B-02 → **ATS-104** 验收标准须补入「构建镜像含 MSVC C++ 构建工具工作负载」**与「仓库提供 `src-tauri/icons/icon.ico`（或 `bundle.icon` 列出 `.ico`）」**，并明确「**验收以 `cargo build`（含最终链接）为准，不以 `cargo check` 为准**」；ATS-102 的 CI 脚本须固定该镜像。**上述为已知必要条件而非充分条件**——B-02 成因清单尚未穷尽（§4 B-02）。**ATS-102 进展**：CI workflow 已用 `runs-on: windows-2022`（自带 VS 2022 生成工具）固定镜像基线；但**未加入 Rust/Tauri job**——仓库现状下该 job 必然失败（B-02），加一个必红的 job 只会使门禁失效。该 job 属 ATS-104 交付范围，届时须连同 `.ico` 与 MSVC 链一并加入（`docs/17-BUILD-CI.md` §6.4）。
  - B-03 → **ATS-108**（取消/超时/子进程树回收与重启 ST）须明确覆盖「cancelling 状态恢复」；ATS-112 须覆盖「终态操作幂等」**与错误归类/路径泄漏**（后者根因在 `server/index.mjs:2748` 的统一错误状态映射，见 §3.2）。**ATS-102 追加发现**：`cancelRun()` 用 `spawn('taskkill', ...)` 强杀子进程树，但该 spawn 的 'error' 事件**无人监听**——taskkill 不可用时 ENOENT 变成 unhandled 'error' 事件，**整个 Bridge 进程崩溃**。这与 B-03 是**两处不同的缺陷**，须一并覆盖（`docs/evidence/ATS-102/05-windows-shell-path-pitfall.log`）。
  - **B-01 与 B-03 须同批修复与回归**（§4 B-03 耦合说明）。- **阶段门禁**：在 B-01/B-02/B-03 关闭前，ATS-116（v0.1.1 质量门）不应放行，阶段出厂检查「设计一致性」「UT/IT」「ST/UAT」三项保持「待检查」。
- **文档同步**：本文件、`docs/14-REVIEW-VERIFICATION.md`、`docs/13-ROADMAP.md` 与 `README.md` 对 B-02 的描述以本文 §4 为准，且四处口径一致（含 `icon.ico` 仓库缺陷与「成因清单未穷尽」的限定）。

## 9. 冻结声明

- 本基线描述的是 commit `c68bc0c` 及本任务新增文档后的状态。
- **未实现项一律标注 DESIGNED，不得在下游文档、发行说明或对外材料中称为已实现。**
- 任何对本基线的修改必须附新的可执行证据（命令 + 实际输出），并更新 `docs/evidence/ATS-101/` 与 `docs/WBS.xlsx`。§3.1 的端口清单另须通过 `tools/ats101-probes/scenario-d-port-audit.mjs` 校验。
- 下一版基线（v0.1.2 候选）触发条件：B-01/B-02/B-03 关闭 + ST-001~024 有实机结论。
