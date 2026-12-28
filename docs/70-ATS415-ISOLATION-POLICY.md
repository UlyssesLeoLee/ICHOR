# 70｜ATS-415 设计：Docker/VM 可信度分级执行 PoC（ai-isolation-policy/v1）

- 泳道：W8 泳道 A（`agent/w8/isolation-policy` / `F:/ICHOR-wt/w8-isolation-policy`），基线 `972c716`。
- 契约权威：`docs/70-DEV-WBS-2026-12-W8.md` §1、§2.1、§3。
- 交付口径：**设计先行**——本设计文档与 `.quality` 双登记先于实现提交；本泳道不改 `server/index.mjs`、`docs/WBS.xlsx`、`docs/00-INDEX.md`、`CHECKSUMS.sha256` 或任何已有测试/W7 文件面。

## 1. 宿主事实与未验证边界（如实记录）

2026-12-28 宿主实测：

1. Docker CLI 29.9.2 存在，但 Docker 守护进程未运行：`npipe:////./pipe/dockerDesktopLinuxEngine` 不可达。
2. `wsl.exe` 被宿主安全策略列入程序黑名单，**不可调用**。

因此本交付**不声称完成真实 Docker/VM 执行实测**。真实宿主能力探针 `tools/ats415-probes/probe-isolation.mjs` 仅以只读文件/命名管道存在性检查记录 `daemonUnavailable` 与 `wslBlockedByPolicy`，绝不启动 Docker 守护进程或调用 `wsl.exe`；在该宿主能力下，非可信与未知可信度项目的真实计划落为 `block`（`ISOLATION_REQUIRED_UNAVAILABLE`）。IT 通过在 `os.tmpdir()` 注入的隔离 runner 执行真实受控命令，验证「仅在已验证隔离能力存在时经注入 runner 执行」这一策略闭环。

## 2. 模块面与纯核心边界

| 文件 | 责任 |
|---|---|
| `server/ai/isolation/contract.mjs` | `ISOLATION_POLICY_CONTRACT_VERSION='ai-isolation-policy/v1'`、`ISOLATION_POLICY_ERROR_CODES`、`describeIsolationPolicyContract()`、`canonicalJson` + SHA-256、绝对路径脱敏与证据引用校验 |
| `server/ai/isolation/model.mjs` | `classifyProjectTrust`、`planIsolation`、`planDigest`、`executeWithIsolation`、`bypass`/`forceLocal`/`runUntrustedLocally` |
| `server/ai/isolation/handler.mjs` | `createIsolationPolicyHandler({probe?,runners?})` 路由与结构化脱敏错误 |
| `server/ai/isolation/index.mjs` | 统一 barrel re-export |

核心仅依赖 `node:crypto`，零 `node:fs` / `node:child_process` / 网络。`tools/ats415-probes/**` 与测试/IT 层才允许宿主只读探测、临时目录与注入 runner。静态守护 `tools/ats415-probes/no-local-exec.mjs` 扫描 `server/ai/isolation/**` 禁止 `fs.writeFile`、`git commit`、`git push`、`execSync`、`spawn` 与 `node:fs`/`node:child_process` 导入。

## 3. 契约细则

### 3.1 常量与契约描述

`ISOLATION_POLICY_CONTRACT_VERSION='ai-isolation-policy/v1'`；错误码集中于 `ISOLATION_POLICY_ERROR_CODES`，含 `ISOLATION_REQUIRED_UNAVAILABLE`、`ISOLATION_POLICY_RUNNER_UNAVAILABLE`、`ISOLATION_POLICY_EVIDENCE_INVALID`、`ISOLATION_POLICY_BYPASS_FORBIDDEN` 等。`describeIsolationPolicyContract()` 返回冻结对象，不含绝对路径、盘符、UNC 或密钥；body 上限 1MB。

### 3.2 `classifyProjectTrust(input)`

输入 `{ path?, gitRemote?, dirty?, declaredTrust?, source? }` → `{ trust, tier, reasons, evidenceRefs, digest }`。

- `trust='untrusted'`（任一命中即降级，优先级最高）：`declaredTrust==='untrusted'` 或非法声明；`source` 非空且不在 `['local-trusted','verified-requirement-import']`；`dirty===true`；`gitRemote` 非空且不在允许列表 `['https://github.com/UlyssesLeoLee/ICHOR.git','git@github.com:UlyssesLeoLee/ICHOR.git']`。
- 否则若必要信息缺失（`path`、`declaredTrust`、`source`、`dirty`、`gitRemote` 任一不可核）→ `trust='unknown'`。
- 全部可核且可信 → `trust='trusted'`。
- `tier`：`T2=trusted`、`T1=unknown`、`T0=untrusted`。
- `reasons` 逐条为 `{ code, label, severity }`，`evidenceRefs` 逐条结构化；路径与远端只以 SHA-256 前缀入证据，**绝不回显绝对路径**。`digest=sha256Hex(canonicalJson(body))`。

### 3.3 `planIsolation({trust,capabilities,request?})`

返回 `{ decision, executionAllowed, trust, isolationKind, reasons, evidenceRefs, errorCode, digest }`。

| 条件 | decision | executionAllowed | isolationKind | errorCode |
|---|---|---|---|---|
| `trusted` 且 `capabilities.local.allowed===true && available!==false` | `allow-local` | `true` | `none` | `null` |
| `untrusted`/`unknown` 且 `capabilities.isolation` 满足 `kind∈{docker,vm}`、`available===true`、`verified===true`、`imagePolicy.nonPrivileged===true && readOnly===true` | `require-isolation` | `true` | `docker`/`vm` | `null` |
| 其余一切情况 | `block` | `false` | `null` | `ISOLATION_REQUIRED_UNAVAILABLE` |

`unknown` 绝不当 `trusted`；`require-isolation` 仅允许经注入 runner 在隔离环境执行。计划摘要覆盖 `decision`、`executionAllowed`、`isolationKind` 与全部理由/证据，防决策篡改。

### 3.4 `executeWithIsolation(plan,{runner,actor?})`

先校验计划摘要与允许决策（block 或摘要漂移一律拒绝），再要求注入 `runner`；缺失抛 `ISOLATION_POLICY_RUNNER_UNAVAILABLE`。runner 返回的 `outcome` 必须含布尔 `ok`、十六进制 `digest` 与非空结构化 `evidenceRefs`（无绝对路径），否则抛 `ISOLATION_POLICY_EVIDENCE_INVALID`。结果由 outcome 决定（`ok` 原样返回，不自动标通过）。

### 3.5 恒拒旁路

`bypass()`、`forceLocal()`、`runUntrustedLocally()` 恒抛 `ISOLATION_POLICY_BYPASS_FORBIDDEN`。

### 3.6 HTTP handler

`createIsolationPolicyHandler({probe?,runners?})` 返回 `(req,res)=>Promise<boolean>`；非 `/api/isolation` 路径返回 `false`。

- `GET /api/isolation/contract` → 200 契约描述
- `POST /api/isolation/classify` → 200 分级结果
- `POST /api/isolation/plan` → 200 计划（未提供 `capabilities` 时调用注入 `probe`）
- `POST /api/isolation/execute` → 200 执行结果（按 `plan.isolationKind` 选注入 runner）
- `POST /api/isolation/bypass`、`POST /api/isolation/force-local` → 恒 403 `ISOLATION_POLICY_BYPASS_FORBIDDEN`
- 400/403/404/405/500 结构化脱敏，`{ error: CODE }`，不回显内部异常、栈或绝对路径；body 上限 1MB（`ISOLATION_POLICY_BODY_TOO_LARGE`）。

## 4. 测试与负控设计

1. **UT** `tests/ats415-isolation.test.mjs`：三类信任分级、脏树/未知来源/非白名单远程降级、未验证隔离阻断、`unknown` 不放行、缺 runner/缺证明拒绝、恒拒 bypass、handler 全部路由/错误码/脱敏/body 上限/500 脱敏。
2. **IT** `tests/ats415-isolation-it.test.mjs`：真实只读宿主能力探测 + 注入 runner 在 `os.tmpdir()` 执行真实受控命令；断言非可信项目在当前宿主能力下 `block`；注入已验证隔离能力后仅经 runner 执行且产物留在临时目录；真实 HTTP 使用 `freePort()` + `ATS_DATA_DIR` + `ATS_PORT`（文档口径「默认端口（ATS_PORT）」，`http.createServer(createIsolationPolicyHandler(...))`）；响应无绝对路径。
3. **负控** `tests/ats415-mutation.test.mjs`：在 `os.tmpdir()` 临时副本注入缺陷，临时副本行尾统一规范化 LF；M1–M10 红绿成对：
   - M1 untrusted 放行本地；M2 unknown 当 trusted；M3 未验证隔离仍放行；M4 非特权/只读策略失效；
   - M5 缺 runner 静默通过；M6 runner 缺证明放行；M7 bypass 放行；M8 digest 不覆盖决策；
   - M9 handler 回显绝对路径；M10 500 错误脱敏失效。
4. **探针** `tools/ats415-probes/probe-isolation.mjs`：P1–P8 只读实测，末行 `PROBE pass: N / N`（N≥6）。
5. **静态守护** `tools/ats415-probes/no-local-exec.mjs`：正控 `POSITIVE_EXIT 0`，`--inject` 临时副本 `INJECT_EXIT 1` 且退出码 1。

## 5. 证据与 WBS 更新器

证据日志 `docs/evidence/ATS-415/01-probe.log` .. `05-static-guard.log` 由真实命令产出，头部含 commit 锚点、`node --version`、`process.platform`。`tools/update_wbs_ats415.py` 仿 `tools/update_wbs_ats408.py`，从上述 5 个日志读取数字（缺日志即拒写），写 ATS-415 行 `待审核` / `1` / `0`，T 列以 `【ATS-415】` 标记并如实写明「真 Docker/VM 执行未验证（宿主守护进程未运行、WSL 被安全策略阻断）」；`tools/wbs_common.py` 的 `MARKERS` 仅增补 `【ATS-415】` 一项。幂等、任意顺序不降级，仅用 `--xlsx PATH` 副本自验，不在真实 `docs/WBS.xlsx` 上运行。

## 6. 设计核验索引

- `.quality/docs/server/ai/isolation/*.mjs.md`
- `.quality/test-design/server/ai/isolation/*.mjs.test.md`
