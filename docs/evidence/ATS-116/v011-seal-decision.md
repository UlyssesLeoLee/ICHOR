# ATS-116 · v0.1.1 版本封板判定

- 判定：**按所有者风险豁免封板 / SEALED_BY_OWNER_WAIVER**（不签发实名人工出厂验收单）
- 技术基线：ATS-114 ST-001~024 技术实测 22/24 PASS；ST-020 已由 GitHub Actions Linux/macOS 真实 Runner 闭环；ST-013（物理断网）、ST-014（同 LAN 他机）技术状态仍为 PENDING，物理环境未实测。
- 风险豁免依据：项目所有者会话内授权凭证 `STWAIVER-644fee218473`（角色身份 `OWNER-SESSION-AUTHORIZATION`，授权原文 SHA-256 `644fee21847386d0e814c1fc692eb9d3763550df59478fdd2303c89a091f9219`，会话 `28c822fd-f7f8-4d19-b1b3-48beab61e8f6`，授权时间 `2026-12-31T15:05:45-08:00`；前序两份含明确风险接受声明的授权原文 SHA-256 见 `docs/evidence/ATS-114/ST-OWNER-WAIVER.json`），按 WBS 验收标准「所有 P0 条件有证据或明确风险豁免」关闭剩余外部环境风险。
- 诚实边界：风险豁免不等于技术实测 PASS、不等于实名人工手写签字（realNameSignatures=0）、不等于试点用户 UAT 已执行；签名安装包、多平台代码签名证书与生产租户 UAT 仍按同一授权接受剩余风险。
- 后续可升级路径：若取得物理断网机器或同 LAN 第二台物理主机，按 `docs/evidence/ATS-114/EXTERNAL-ST-RUNBOOK.md` 运行 `external-env-probe.mjs` 可将 ST-013/014 转为真实技术 PASS。
- 直接环境证据：`docs/evidence/ATS-114/st-matrix.json`、`docs/evidence/ATS-114/ST-OWNER-WAIVER.json` 与 `docs/evidence/ATS-114/EXTERNAL-ST-RUNBOOK.md`。
