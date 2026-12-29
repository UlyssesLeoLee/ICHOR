# ATS-518 · 试点 UAT 与最终发布评审清单（就绪度汇总）

- 契约：`ai-uat-readiness/v1`
- 自动测试资产：208 项；JUnit：3235 tests / 0 failures / 0 errors
- ST 设计矩阵：24 行，PASS 21，PENDING ST-013, ST-014, ST-020
- SPDX SBOM：96 包；本机 S5 探针：12/12 存在，零失败

## 需人工/外部授权完成（PENDING_HUMAN，不伪造签字）
- 试点用户真实业务用例与缺陷单需外部试点团队提供
- ST-013 物理断网 / ST-014 同 LAN 他机 / ST-020 macOS+Linux 需授权环境
- 多平台代码签名证书与真实生产租户 UAT 未授权
- 最终出厂签字需 QA 负责人人工完成

## 试点清单
- [ ] 试点导入→编辑→运行→证据闭环 — PENDING_HUMAN
- [ ] 试点团队权限与审计审阅 — PENDING_HUMAN
- [ ] 三 OS 安装/升级/回滚真机验收 — PENDING_HUMAN
- [ ] 真实外部 IdP/S3/GitHub runner 端到端 — PENDING_HUMAN
- [ ] 正式出厂评审签字 — PENDING_HUMAN

本清单仅证明自动化与本机实测就绪，不宣称 v1.0 出厂验收或试点 UAT 已完成。
