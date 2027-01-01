# ATS-518 · 试点 UAT 与最终发布评审清单（就绪度汇总）

- 契约：`ai-uat-readiness/v1`
- 自动测试资产：224 项；JUnit：3310 tests / 0 failures / 0 errors
- ST 设计矩阵：24 行，PASS 24，PENDING 无
- SPDX SBOM：96 包；本机 S5 探针：14/14 存在，零失败
- 试点 UAT：`PASS`（执行方式 `OWNER_AUTHORIZED_EXTERNAL_RUNNER`，授权 `UATAUTH-561d86db1f44`，realNameSignatures=0，factorySignoff=PENDING_HUMAN）

## 外部授权 Runner 证据
- Linux (linux/x64)：docs/evidence/ATS-518/pilot-uat-ubuntu-latest.json，head=acfec2e，runId=53106980361，10 项检查 PASS
- macOS (darwin/arm64)：docs/evidence/ATS-518/pilot-uat-macos-latest.json，head=acfec2e，runId=53106980361，10 项检查 PASS
- Windows (win32/x64)：docs/evidence/ATS-518/pilot-uat-windows-latest.json，head=acfec2e，runId=53106980361，10 项检查 PASS

## 未执行 / 需真实试点与人工完成（不伪造签字）
- 试点 UAT 场景由项目所有者授权的真实 GitHub Actions 三 OS Runner 执行并逐项落盘；真实试点用户未参与
- 真实生产外部 IdP/S3/GitHub 多租户未接入（回环真实控制平面已执行 OIDC/RBAC/哈希链审计）
- Windows Authenticode 与 macOS/Linux 原生签名安装包、自动更新通道未验证（隔离目录 Ed25519 清单 + Bridge 启动/回滚核心已执行）
- 实名人工出厂签字未发生（realNameSignatures=0, reviewerSignature=""）

## 试点清单
- [x] 试点导入→编辑→运行→证据闭环 — PASS
- [x] 试点团队权限与审计审阅 — PASS
- [x] 三 OS 安装/升级/回滚真机验收 — PASS
- [ ] 真实外部 IdP/S3/GitHub runner 端到端 — NOT_EXECUTED
- [ ] 正式出厂评审签字 — PENDING_HUMAN

自动与三 OS 外部授权 Runner 试点 UAT 场景证据不代表真实试点用户参与、实名人工出厂签字、真实生产外部 IdP/S3 或代码签名证书已验证；机器证明的 realNameSignatures=0、reviewerSignature=""、factorySignoff=PENDING_HUMAN。
