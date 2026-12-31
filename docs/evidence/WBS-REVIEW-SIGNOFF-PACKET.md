# 74 项待审核逐项复核与签字包

- 契约：`ai-wbs-review-packet/v1` · 实测 HEAD：`e635f84d` · WBS blob SHA-256：`af511db507b3a742ec427be2efd16c8bb3ce6572514b6f98a4ebd1e7466d31ed`
- 待审核：74 项（按阶段：S1 12, S2 15, S3 13, S4 12, S5 18, S6 4）
- 签字纪律：逐项具名人工签字/显式风险豁免，或项目所有者在会话内显式授权（OWNER-SESSION-AUTHORIZATION，原文与 SHA-256 独立入账本）后方可改状态；禁止无凭证批量翻转与代填姓名。

## 需授权环境或显式风险豁免的外部检查
- ST-013 物理断网（非回环硬阻断仿真已 PASS，物理适配器/线缆断开需授权物理环境）
- ST-014 同 LAN 他机（本机非回环地址已 PASS，第二台物理主机需授权环境）
- ST-020 macOS/Linux 实机（已由 GitHub Actions ubuntu-latest / macos-latest / macos-15-intel 实测 PASS）
- ATS-415 Linux Docker 隔离（已由 GitHub Actions ubuntu-latest 真实 Docker 守护进程与容器执行实测 PASS）
- Windows npipe Docker 守护进程 / wsl.exe（本机不可达/被安全策略阻断，需授权物理宿主）
- 真实外部 IdP / S3 / GitHub 生产 Runner / 生产多租户
- Windows Authenticode 与 macOS/Linux 签名证书
- 试点用户 UAT 与最终出厂评审签字

## 逐项签字表（签字栏留空，本工具不代签、不改状态）

| WBS | 阶段 | 人日 | 复核入口 | 证据文件数 | 关键阻断 | 复核人签字 | 复核结论 | 豁免编号 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ATS-102 | S1 | 3 | `docs/evidence/ATS-102/README.md` | 18 | 否 | （空） | 待复核 | （空） |
| ATS-103 | S1 | 4 | `docs/evidence/ATS-103/README.md` | 16 | 是 | （空） | 待复核 | （空） |
| ATS-104 | S1 | 4 | `docs/evidence/ATS-104/README.md` | 5 | 是 | （空） | 待复核 | （空） |
| ATS-106 | S1 | 3 | `docs/evidence/ATS-106/README.md` | 11 | 否 | （空） | 待复核 | （空） |
| ATS-107 | S1 | 4 | `docs/evidence/ATS-107/README.md` | 11 | 是 | （空） | 待复核 | （空） |
| ATS-108 | S1 | 4 | `docs/evidence/ATS-108/README.md` | 12 | 是 | （空） | 待复核 | （空） |
| ATS-109 | S1 | 4 | `docs/evidence/ATS-109/01-probe-reporter.log` | 5 | 是 | （空） | 待复核 | （空） |
| ATS-111 | S1 | 4 | `docs/evidence/ATS-111/README.md` | 13 | 否 | （空） | 待复核 | （空） |
| ATS-113 | S1 | 3 | `docs/evidence/ATS-113/README.md` | 7 | 否 | （空） | 待复核 | （空） |
| ATS-114 | S1 | 5 | `docs/evidence/ATS-114/EXTERNAL-ST-RUNBOOK.md` | 13 | 是 | （空） | 待复核 | （空） |
| ATS-115 | S1 | 3 | `docs/evidence/RELEASE/ai-test-studio-v0.1.0.zip` | 5 | 否 | （空） | 待复核 | （空） |
| ATS-116 | S1 | 3 | `docs/evidence/ATS-116/v011-seal-decision.md` | 1 | 是 | （空） | 待复核 | （空） |
| ATS-201 | S2 | 4 | `docs/evidence/ATS-201/README.md` | 15 | 否 | （空） | 待复核 | （空） |
| ATS-202 | S2 | 6 | `docs/evidence/ATS-202/README.md` | 21 | 是 | （空） | 待复核 | （空） |
| ATS-203 | S2 | 4 | `docs/evidence/ATS-203/README.md` | 11 | 否 | （空） | 待复核 | （空） |
| ATS-204 | S2 | 5 | `docs/evidence/ATS-204/README.md` | 19 | 否 | （空） | 待复核 | （空） |
| ATS-205 | S2 | 6 | `docs/evidence/ATS-205/README.md` | 12 | 是 | （空） | 待复核 | （空） |
| ATS-206 | S2 | 4 | `docs/evidence/ATS-206/README.md` | 14 | 否 | （空） | 待复核 | （空） |
| ATS-207 | S2 | 4 | `docs/evidence/ATS-207/README.md` | 10 | 否 | （空） | 待复核 | （空） |
| ATS-208 | S2 | 5 | `docs/evidence/ATS-208/README.md` | 25 | 是 | （空） | 待复核 | （空） |
| ATS-209 | S2 | 5 | `docs/evidence/ATS-209/README.md` | 26 | 否 | （空） | 待复核 | （空） |
| ATS-211 | S2 | 4 | `docs/evidence/ATS-211/README.md` | 9 | 否 | （空） | 待复核 | （空） |
| ATS-212 | S2 | 4 | `docs/evidence/ATS-212/README.md` | 16 | 否 | （空） | 待复核 | （空） |
| ATS-213 | S2 | 5 | `docs/evidence/ATS-213/README.md` | 18 | 否 | （空） | 待复核 | （空） |
| ATS-214 | S2 | 5 | `docs/evidence/ATS-214/README.md` | 17 | 否 | （空） | 待复核 | （空） |
| ATS-215 | S2 | 6 | `docs/evidence/ATS-215/README.md` | 25 | 否 | （空） | 待复核 | （空） |
| ATS-219 | S2 | 5 | `docs/evidence/ATS-219/README.md` | 9 | 是 | （空） | 待复核 | （空） |
| ATS-301 | S3 | 5 | `docs/evidence/ATS-301/README.md` | 19 | 否 | （空） | 待复核 | （空） |
| ATS-302 | S3 | 5 | `docs/evidence/ATS-302/01-probe-wdio-service.log` | 5 | 否 | （空） | 待复核 | （空） |
| ATS-304 | S3 | 6 | `docs/evidence/ATS-304/README.md` | 3 | 是 | （空） | 待复核 | （空） |
| ATS-305 | S3 | 4 | `docs/evidence/ATS-305/ut.log` | 1 | 否 | （空） | 待复核 | （空） |
| ATS-307 | S3 | 5 | `docs/evidence/ATS-307/README.md` | 11 | 否 | （空） | 待复核 | （空） |
| ATS-308 | S3 | 5 | `docs/evidence/ATS-308/README.md` | 14 | 否 | （空） | 待复核 | （空） |
| ATS-310 | S3 | 7 | `docs/evidence/ATS-310/README.md` | 8 | 否 | （空） | 待复核 | （空） |
| ATS-311 | S3 | 5 | `docs/evidence/ATS-311/01-probe-trace-locator.log` | 3 | 否 | （空） | 待复核 | （空） |
| ATS-312 | S3 | 6 | `docs/evidence/ATS-312/README.md` | 7 | 否 | （空） | 待复核 | （空） |
| ATS-313 | S3 | 4 | `docs/evidence/ATS-313/README.md` | 6 | 否 | （空） | 待复核 | （空） |
| ATS-314 | S3 | 7 | `docs/evidence/ATS-314/README.md` | 8 | 否 | （空） | 待复核 | （空） |
| ATS-316 | S3 | 4 | `docs/evidence/PLATFORM-MATRIX.md` | 2 | 否 | （空） | 待复核 | （空） |
| ATS-317 | S3 | 5 | `docs/evidence/ATS-317/ut.log` | 1 | 否 | （空） | 待复核 | （空） |
| ATS-401 | S4 | 5 | `docs/evidence/ATS-401/README.md` | 11 | 否 | （空） | 待复核 | （空） |
| ATS-402 | S4 | 5 | `docs/evidence/ATS-402/README.md` | 29 | 否 | （空） | 待复核 | （空） |
| ATS-403 | S4 | 5 | `docs/evidence/ATS-403/README.md` | 19 | 否 | （空） | 待复核 | （空） |
| ATS-407 | S4 | 6 | `docs/evidence/ATS-407/01-probe.log` | 9 | 否 | （空） | 待复核 | （空） |
| ATS-408 | S4 | 6 | `docs/evidence/ATS-408/01-probe.log` | 8 | 是 | （空） | 待复核 | （空） |
| ATS-409 | S4 | 5 | `docs/evidence/ATS-409/01-probe.log` | 5 | 否 | （空） | 待复核 | （空） |
| ATS-410 | S4 | 7 | `docs/evidence/ATS-410/README.md` | 6 | 否 | （空） | 待复核 | （空） |
| ATS-411 | S4 | 5 | `docs/evidence/ATS-411/README.md` | 11 | 否 | （空） | 待复核 | （空） |
| ATS-412 | S4 | 6 | `docs/evidence/ATS-412/README.md` | 10 | 否 | （空） | 待复核 | （空） |
| ATS-415 | S4 | 8 | `docs/evidence/ATS-415/README.md` | 8 | 是 | （空） | 待复核 | （空） |
| ATS-416 | S4 | 4 | `docs/evidence/ATS-416/README.md` | 6 | 否 | （空） | 待复核 | （空） |
| ATS-417 | S4 | 8 | `docs/evidence/ATS-417/README.md` | 6 | 是 | （空） | 待复核 | （空） |
| ATS-501 | S5 | 5 | `docs/evidence/ATS-501/README.md` | 6 | 否 | （空） | 待复核 | （空） |
| ATS-502 | S5 | 8 | `docs/evidence/ATS-502/README.md` | 10 | 是 | （空） | 待复核 | （空） |
| ATS-503 | S5 | 8 | `docs/evidence/ATS-503/enrollment-reconnect.json` | 1 | 否 | （空） | 待复核 | （空） |
| ATS-504 | S5 | 7 | `docs/evidence/ATS-504/worktree-isolation.json` | 1 | 否 | （空） | 待复核 | （空） |
| ATS-505 | S5 | 5 | `docs/evidence/ATS-505/ci-backfill.json` | 1 | 否 | （空） | 待复核 | （空） |
| ATS-506 | S5 | 7 | `docs/evidence/ATS-506/README.md` | 9 | 否 | （空） | 待复核 | （空） |
| ATS-507 | S5 | 8 | `docs/evidence/ATS-507/oidc-rbac.json` | 1 | 否 | （空） | 待复核 | （空） |
| ATS-508 | S5 | 7 | `docs/evidence/ATS-508/oidc-rbac.json` | 1 | 是 | （空） | 待复核 | （空） |
| ATS-509 | S5 | 6 | `docs/evidence/ATS-509/s3-evidence.json` | 1 | 否 | （空） | 待复核 | （空） |
| ATS-510 | S5 | 7 | `docs/evidence/ATS-510/sync-conflict.json` | 1 | 否 | （空） | 待复核 | （空） |
| ATS-511 | S5 | 4 | `docs/evidence/ATS-511/ut.log` | 1 | 否 | （空） | 待复核 | （空） |
| ATS-512 | S5 | 6 | `docs/evidence/ATS-512/README.md` | 12 | 否 | （空） | 待复核 | （空） |
| ATS-513 | S5 | 8 | `docs/evidence/ATS-513/team-console.json` | 1 | 否 | （空） | 待复核 | （空） |
| ATS-514 | S5 | 7 | `docs/evidence/ATS-514/exploration-poc.json` | 1 | 否 | （空） | 待复核 | （空） |
| ATS-515 | S5 | 7 | `docs/evidence/ATS-515/load-soak.json` | 1 | 是 | （空） | 待复核 | （空） |
| ATS-516 | S5 | 7 | `docs/evidence/ATS-516/security-probe.json` | 1 | 是 | （空） | 待复核 | （空） |
| ATS-517 | S5 | 8 | `docs/evidence/ATS-517/upgrade-rollback.json` | 1 | 否 | （空） | 待复核 | （空） |
| ATS-518 | S5 | 8 | `docs/evidence/ATS-518/uat-checklist.md` | 2 | 是 | （空） | 待复核 | （空） |
| ATS-601 | S6 | 5 | `docs/evidence/ATS-601/README.md` | 13 | 否 | （空） | 待复核 | （空） |
| ATS-602 | S6 | 5 | `docs/evidence/ATS-602/README.md` | 14 | 否 | （空） | 待复核 | （空） |
| ATS-603 | S6 | 8 | `docs/evidence/ATS-603/README.md` | 11 | 是 | （空） | 待复核 | （空） |
| ATS-606 | S6 | 5 | `docs/evidence/ATS-606/README.md` | 10 | 否 | （空） | 待复核 | （空） |

## 显式风险豁免模板（需责任人与 QA 负责人署名）

- 豁免范围（WBS ID / ST ID / 平台）：
- 未验证事实与风险等级：
- 补偿控制（本地实测证据、上线后监控与回退方案）：
- 有效期与复测条件：
- 责任人签字 / 日期：
- QA 负责人签字 / 日期：

## 项目所有者会话内授权模板（无实名签字路径时）

```text
授权主体: 项目所有者
授权范围: ALL-BLOCKED
授权声明: 本人作为项目所有者授权按风险豁免关闭上述关键阻断并接受未验证外部环境的剩余风险
授权时间: <真实时间戳>
会话标识: <真实会话 ID>
```

归档后执行 `python tools/human_signoff_oneclick.py --authorization <授权文本> --commit`；
授权以 `OWNER-SESSION-AUTHORIZATION` 角色身份记入 `docs/evidence/WBS-OWNER-AUTHORIZATION-AUDIT.jsonl`，不冒充实名人工签字。

本包仅汇总真实证据与留空签字栏，不宣称任何待审核项已通过或已签字。
