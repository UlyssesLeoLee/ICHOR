# 人工复核签字输入格式（ai-wbs-human-signoff/v1）

本文件定义 `tools/ingest_review_signoff.py --signoff <PATH>` 接受的外部输入。输入文件必须由复核人提供，**不得由项目自动化脚本生成或代签**。校验失败时整批拒绝、不写工作簿。

## JSON 结构

```json
{
  "contract": "ai-wbs-human-signoff/v1",
  "waivers": [
    {
      "id": "WAIVER-2026-001",
      "approvedBy": "QA 负责人姓名",
      "riskAccepted": true,
      "scope": ["ATS-xxx"],
      "reason": "风险接受理由与补偿控制",
      "validUntil": "2027-01-01"
    }
  ],
  "verdicts": [
    {
      "id": "ATS-xxx",
      "reviewer": "复核人真实姓名",
      "verdict": "通过",
      "evidenceChecked": true,
      "environmentEvidence": "docs/evidence/<ID>/某真实外部探针日志",
      "waiverReference": "",
      "note": "复核说明"
    }
  ]
}
```

## 硬约束

1. `id` 必须来自 `docs/evidence/WBS-REVIEW-SIGNOFF-PACKET.json` 的 74 项 `待审核` 列表，且同一批内不得重复；`已完成` 行不得再次提交。
2. `reviewer` 与 `waivers[].approvedBy` 为去空白后的真实署名，长度 2–40 且含汉字或拉丁字母，禁止 `ai/bot/auto/agent/local-qa/system/claude/codebuddy/test/qa-bot` 等自动化前缀，也禁止 `<真实姓名>` / `待填写` / `待定` / `TBD` / `模板` / `Template` / `XXX` / `anonymous` 等占位符（豁免编号同样禁止占位符）；`waivers[].scope` 不得使用 `*` 通配，必须逐项列出 WBS ID。
3. `verdict` 仅接受 `通过` / `豁免通过` / `不通过`；`不通过` 不翻转状态，只写入审计账本 `docs/evidence/WBS-SIGNOFF-AUDIT.jsonl`。`ATS-203` / `ATS-308` / `ATS-403` 判 `通过` 或 `豁免通过` 时，`note` 必须包含对 `BASELINE-FAILURES.md` 的显式处置结论（复跑 / 定性 / 修复后），否则拒绝。
4. `evidenceChecked` 必须为 `true`，表示复核人已核对 `reviewEntry` 指向的既有证据入口。
5. `关键阻断=是` 的行若判 `通过`，必须提供 `environmentEvidence`：指向 `docs/evidence/<WBS>/` 下的真实探针产物（`.log/.json/.xml/.txt/.csv/.png/.jpg/.webm/.mp4`，排除 README/SUMMARY/MATRIX/CHECKLIST 与治理文档，不得含 `..` 或绝对路径），且工作树文件与 `HEAD` blob 一致、该 blob 的 SHA-256 与 `CHECKSUMS.sha256` 登记值完全相同；不得借 `waiverReference` 走 `通过`，基于豁免关闭必须判 `豁免通过`。任何 `waiverReference` 须为字符串，且对应 `waivers` 中具名人类 `approvedBy`、布尔 `riskAccepted=true`、`scope` 显式覆盖该 WBS 的豁免记录；审计账本记录豁免原文 `reason` 与 `sourceWaiverSha256`。
6. 仅 `通过` / `豁免通过` 将 `状态` 置 `已完成`、`完成率` 置 `1`、`剩余人日` 置 `0`，并同步 `总览` 缓存值；每条处理记录连同输入文件 SHA-256 追加到 `docs/evidence/WBS-SIGNOFF-AUDIT.jsonl`。
7. 变更前后须运行 `python tools/wbs_completion_proof.py`、`python tools/verify_checksums.py` 与 ATS-301 门禁；刷新 `CHECKSUMS.sha256` 后提交。

## 外部授权环境清单（需实测证据或显式风险豁免）

- ST-013 物理断网、ST-014 同 LAN 他机（需物理授权环境）
- ST-020 macOS/Linux（已由 GitHub Actions 三 OS 真实 Runner 实测 PASS，见 `docs/evidence/ATS-114/st-020-*.json`）
- ATS-415 Linux Docker 隔离（已由 GitHub Actions ubuntu-latest 真实 Docker 守护进程实测 PASS，见 `docs/evidence/ATS-415/docker-external-linux.json`）
- Windows npipe Docker 守护进程 / wsl.exe（当前 `dockerDesktopLinuxEngine` 不可达、WSL 被安全策略阻断）
- 真实外部 IdP / S3 / GitHub 生产 Runner / 生产多租户
- Windows Authenticode 与 macOS/Linux 签名证书
- 试点用户 UAT 与最终出厂评审签字

## 纯文本具名豁免转写（降低签字摩擦）

若复核人希望直接以文本签署风险豁免，可按以下格式写入 UTF-8 文件，再转写为上述 JSON 并交给 `ingest_review_signoff.py`：

```text
签字人: 张三
豁免编号: WAIVER-2026-001
风险接受: 本人接受 ST-013/014/020、Docker/WSL 等未验证外部环境的剩余风险
范围: ALL-BLOCKED
签署日期: 2026-12-30
```

- `范围` 支持 `ALL-BLOCKED`（21 项关键阻断）、`ALL-PENDING`（74 项待审核）或逗号分隔的 WBS ID。
- 转写命令：`python tools/waiver_to_signoff.py --waiver <签字文本> --out <signoff.json>`，随后
  `python tools/ingest_review_signoff.py --signoff <signoff.json> --dry-run`。
- `tools/waiver_to_signoff.py` 仅逐字转写人类署名与风险接受语句，拒绝 `ai/bot/auto/agent/...` 前缀、
  占位符署名（`签字人: <真实姓名>`、`待填写`、`TBD` 等模板不可直接摄入）、否定式风险接受
  （「不接受」/「decline」）、`*` 通配与未知 WBS ID；原文全文逐字进入 `waiver.reason`，
  原文 SHA-256 进入 `sourceWaiverSha256` 与审计账本。**不得由自动化代填签字人**。

## 项目所有者会话内授权（`ai-wbs-owner-authorization/v1`）

当项目所有者无法提供实名手写签字、但可在会话内给出显式授权时，使用与具名签字**严格分账**的第二条合规路径：

```text
授权主体: 项目所有者
授权范围: ALL-BLOCKED
授权声明: 本人作为项目所有者授权按风险豁免关闭上述关键阻断并接受未验证外部环境的剩余风险
授权时间: 2026-12-30T23:54:25-08:00
会话标识: <真实会话 ID>
```

- `授权主体` 只接受角色 `项目所有者` / `所有者` / `OWNER`；转写器固定输出 `principalRole=OWNER-SESSION-AUTHORIZATION`，**不编造、不推断真实姓名**。
- `授权范围` 支持 `ALL-BLOCKED`（21 项）、`ALL-PENDING`（74 项）或显式 WBS ID 列表，禁止 `*`。
- `授权声明` 须含明确「授权」与正向「接受剩余风险」，拒绝否定式或占位符；须提供真实 `授权时间` 与 `会话标识`。
- 一键命令：`python tools/human_signoff_oneclick.py --authorization <授权文本> --commit`（`--commit` 必填：校验和清单基于已提交 git blob，摄入内容→清单→证明/审计→清单须按顺序提交后逐道门禁复验），依次转写、干跑、逐项摄入并刷新全部门禁。
- 审计账本为 `docs/evidence/WBS-OWNER-AUTHORIZATION-AUDIT.jsonl`（含授权原文 SHA-256、会话 ID、逐项 ID、证据入口）；`reviewerSignature` 恒空，完成证明中 `ownerAuthorization.realNameSignatures=0`，出厂结论记为 `OWNER_AUTHORIZED` 而非实名签字。

## ST 封板与试点 UAT 所有者风险豁免（`ai-st-owner-waiver/v1`）

WBS 授权关闭之后，仍未在物理授权环境实测的 ST-013（物理断网）、ST-014（同 LAN 他机）与试点用户 UAT，可按 WBS 验收标准「所有 P0 条件有证据或明确风险豁免」由项目所有者在会话内授权关闭，不要求伪造技术 PASS 或实名签字：

- 凭证工具：`python tools/st_owner_waiver.py --authorization <逐字授权原文> --prior-auth <前序授权原文> ... --conversation-id <真实会话 ID> --authorized-at <ISO-8601>`。
- 固定角色身份 `OWNER-SESSION-AUTHORIZATION`，`scope` 为精确枚举 `ST-013,ST-014,ATS-116-SEAL,ATS-518-PILOT-UAT`（禁止 `*`）；须绑定两笔已入账前序授权原文的 SHA-256（承载明确风险接受声明）与同一会话 ID。
- 归档：`docs/evidence/ATS-114/ST-OWNER-WAIVER-AUTH-<SHA12>.txt`（逐字原文）、`docs/evidence/ATS-114/ST-OWNER-WAIVER.json`（当前凭证）、`docs/evidence/ATS-114/ST-OWNER-WAIVER-AUDIT.jsonl`（账本）。
- 联动效果：`st-matrix.json` 输出 `verdict=SEALED_BY_OWNER_WAIVER`、`technicalPass=22/24`、`technicalPending=[ST-013,ST-014]`、`waived=[ST-013,ST-014]`、`pending=[]`；`v011-seal-decision.md` 记为「按所有者风险豁免封板」，不签发实名验收单。
- 硬边界：`technicalPassGranted=false`、`pilotUatExecuted=false`、`realNameSignatures=0`、`reviewerSignature=""`。风险豁免不等于 ST 技术 PASS、不等于实名人工签字、不等于试点 UAT 执行；若后续取得物理环境证据，仍可按 `docs/evidence/ATS-114/EXTERNAL-ST-RUNBOOK.md` 升级为真实技术 PASS。

## ST-013 / ST-014 所有者授权外部 Runner 实测（`ai-st-owner-env-authorization/v1`）

- 适用：项目所有者无法实名署名但授权在真实外部 Runner 上补齐 ST-013 / ST-014 环境实测时，以机器证明替代具名人工 `attestation`，**不替代真实环境检查**。
- 归档：`docs/evidence/ATS-114/ST-EVIDENCE-AUTH-<SHA12>.txt`（逐字授权原文）、`docs/evidence/ATS-114/ST-OWNER-AUTHORIZATION.json`（契约 `ai-st-owner-env-authorization/v1`，`OWNER-SESSION-AUTHORIZATION`，`realNameSignatures=0`，`reviewerSignature=""`）。
- 探针门禁：`tools/ats114-probes/external-env-probe.mjs` 仅在真实 GitHub Actions Runner 元数据（`GITHUB_ACTIONS/GITHUB_RUN_ID/GITHUB_JOB/GITHUB_RUN_ATTEMPT`）与授权原文 SHA-256 同时匹配、且全部环境检查通过时输出 `PASS`；本机携带授权文件仍 FAIL。
- 工作流：`.github/workflows/ats114-st013-st014.yml`；ST-013 以真实网卡链路层下线实测离线工作，ST-014 以同 `/24` 子网独立内核协议栈（`kernel-netns-veth`，`physicalSecondHost=false`）加活跃回环 Bridge 对照实测远程访问拒绝。诚实边界：ST-014 不是第二台物理机箱，实名人工签字仍为 0，试点 UAT 仍未执行。
- 联动效果：`st-matrix.json` 输出 `technicalPass=24/24`、`technicalPending=[]`、`pending=[]`、`verdict=SEALED_BY_EVIDENCE`；`v011-seal-decision.md` 记为「按外部授权 Runner 实测证据封板」，历史豁免 `STWAIVER-644fee218473` 仍保留在审计账本。

## 试点 UAT 所有者授权三 OS 外部 Runner 实测（`ai-pilot-uat-owner-env-authorization/v1`）

- 适用：以与 ST-013/014 相同的项目所有者会话内授权机制，在真实 GitHub Actions Linux/macOS/Windows Runner 上执行试点 UAT 场景探针；机器证明只替代具名人工 `attestation`，**不替代真实产品执行，也不伪造试点用户或出厂签字**。
- 归档：`docs/evidence/ATS-518/UAT-EVIDENCE-AUTH-<SHA12>.txt`（逐字授权原文）、`docs/evidence/ATS-518/UAT-OWNER-AUTHORIZATION.json`（`OWNER-SESSION-AUTHORIZATION`，`realNameSignatures=0`，`reviewerSignature=""`，`realPilotUsersParticipated=false`，`factorySignoffGranted=false`）、`docs/evidence/ATS-518/negative-control-pilot-uat.json`（本机负控）。
- 探针与工作流：`tools/ats518-probes/pilot-uat-probe.mjs`、`.github/workflows/ats518-pilot-uat.yml`；仅当真实 Runner 元数据与逐字授权原文 SHA-256 同时匹配，且 10 项检查（Bridge 启动、导入/信任/发现、受控写回编辑与一次性令牌、Playwright 运行与证据 SHA-256 复算、Chromium UI、OIDC/RBAC/哈希链审计、隔离升级回滚、三 OS Runner）全绿时才输出 `PASS`。
- 联动：`tools/ats518-probes/uat-readiness.mjs` 严格校验三 OS 证据的契约、授权哈希、Runner 元数据、检查项与源码漂移后把 `pilotUat.status` 记为 `PASS`、`executionMode=OWNER_AUTHORIZED_EXTERNAL_RUNNER`；完成证明同步记录 `realPilotUsersParticipated=false`、`realNameSignatures=0`、`factorySignoff=PENDING_HUMAN`。
- 硬边界：真实试点用户业务用例/缺陷单、生产外部 IdP/S3/多租户、Windows Authenticode 与 macOS/Linux 原生签名安装包、实名人工出厂签字仍未执行；`PASS` 仅指授权环境下的真实产品场景闭环。
