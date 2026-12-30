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
2. `reviewer` 为真实署名，长度 ≥ 2，禁止 `ai/bot/auto/agent/local-qa/system/claude/codebuddy/test/qa-bot` 等自动化前缀。
3. `verdict` 仅接受 `通过` / `豁免通过` / `不通过`；`不通过` 不翻转状态，只写入审计账本 `docs/evidence/WBS-SIGNOFF-AUDIT.jsonl`。
4. `evidenceChecked` 必须为 `true`，表示复核人已核对 `reviewEntry` 指向的既有证据入口。
5. `关键阻断=是` 的行若判 `通过`，必须提供存在的 `environmentEvidence` 真实文件，或提供覆盖该 WBS 的 `waiverReference`；判 `豁免通过` 必须有具名 `approvedBy`、`riskAccepted=true` 且 `scope` 覆盖该行的豁免记录。
6. 仅 `通过` / `豁免通过` 将 `状态` 置 `已完成`、`完成率` 置 `1`、`剩余人日` 置 `0`，并同步 `总览` 缓存值；每条处理记录连同输入文件 SHA-256 追加到 `docs/evidence/WBS-SIGNOFF-AUDIT.jsonl`。
7. 变更前后须运行 `python tools/wbs_completion_proof.py`、`python tools/verify_checksums.py` 与 ATS-301 门禁；刷新 `CHECKSUMS.sha256` 后提交。

## 外部授权环境清单（需实测证据或显式风险豁免）

- ST-013 物理断网、ST-014 同 LAN 他机、ST-020 macOS/Linux
- Docker/WSL 守护进程（当前 `dockerDesktopLinuxEngine` 不可达）
- 真实外部 IdP / S3 / GitHub Actions Runner / 生产多租户
- Windows Authenticode 与 macOS/Linux 签名证书
- 试点用户 UAT 与最终出厂评审签字
