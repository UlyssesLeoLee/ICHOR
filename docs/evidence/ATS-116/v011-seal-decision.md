# ATS-116 · v0.1.1 版本封板判定

- 判定：**按外部授权 Runner 实测证据封板 / SEALED_BY_EVIDENCE**（不签发实名人工出厂验收单）
- 技术基线：ATS-114 ST-001~024 技术实测 24/24 PASS；ST-020 已由 GitHub Actions Linux/macOS 真实 Runner 闭环；ST-013 与 ST-014 已由项目所有者会话内授权 STAUTH-0d4c698b367e 下的 GitHub Actions run 53083672323 真实环境检查闭环。
- ST-013：ubuntu-latest Runner 网卡链路层下线（ip-link-down-nic，非回环 IPv4=0、DNS EAI_AGAIN、公网 TCP ENETUNREACH），本地 Bridge + Chromium 导入/发现/运行 passed、0 pageErrors；证据 `docs/evidence/ATS-114/st-013-physical-offline.json`。
- ST-014：同 /24 子网独立内核协议栈（kernel-netns-veth，physicalSecondHost=false）对 bridge-host 命名空间内活跃回环 Bridge（127.0.0.1:4577 health=200）的 10.97.0.1:4577 访问 ECONNREFUSED；配合 ST-014a 与 `tests/ats114-loopback-binding.test.mjs`；证据 `docs/evidence/ATS-114/st-014-lan-peer.json`。诚实边界：对端不是第二台物理机箱，物理机箱形态未实测。
- 授权边界：项目所有者会话内授权（OWNER-SESSION-AUTHORIZATION，授权原文逐字归档）仅替代具名人工 attestation；realNameSignatures=0、reviewerSignature=""；历史风险豁免 STWAIVER-644fee218473 仍保留在审计账本。
- 未闭环项：试点用户 UAT 未执行；真实外部 IdP/S3/生产多租户、Windows Authenticode 与 macOS/Linux 签名证书仍按所有者授权接受剩余风险，不伪造 PASS 或实名签字。
- 直接环境证据：`docs/evidence/ATS-114/st-matrix.json`、`docs/evidence/ATS-114/st-013-physical-offline.json`、`docs/evidence/ATS-114/st-014-lan-peer.json`、`docs/evidence/ATS-114/ST-OWNER-AUTHORIZATION.json` 与 `docs/evidence/ATS-114/EXTERNAL-ST-RUNBOOK.md`。
