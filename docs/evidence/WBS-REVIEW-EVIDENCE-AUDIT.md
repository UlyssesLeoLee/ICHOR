# 待审核证据完整性审计

- 契约：`ai-wbs-review-evidence-audit/v1` · 自测锚点：`1cecbcf8` · WBS blob SHA-256：`a489e4a9d8a1e0d5` · 签字清单 SHA-256：`a945387cc14790d5`
- 条目：**53**（干净 53 / 有问题 0） · 外部阻断项 0
- 本地证据完整性：**PASS** · 人工签字：**PENDING_HUMAN**

> 本审计只验证复核入口与证据文件是否存在、是否退化、工作簿状态是否仍为「待审核」；
> **不代签、不翻转状态**。外部授权环境或显式风险豁免仍需人工提供。

| WBS | 阶段 | 登记文件数 | 实盘文件数 | 外部阻断 | 复核入口 | 问题 |
|---|---|---:|---:|---|---|---|
| ATS-102 | S1 | 18 | 18 | 否 | `docs/evidence/ATS-102/README.md` | 无 |
| ATS-106 | S1 | 11 | 11 | 否 | `docs/evidence/ATS-106/README.md` | 无 |
| ATS-111 | S1 | 13 | 13 | 否 | `docs/evidence/ATS-111/README.md` | 无 |
| ATS-113 | S1 | 7 | 7 | 否 | `docs/evidence/ATS-113/README.md` | 无 |
| ATS-115 | S1 | 5 | 5 | 否 | `docs/evidence/RELEASE/ai-test-studio-v0.1.0.zip` | 无 |
| ATS-201 | S2 | 15 | 15 | 否 | `docs/evidence/ATS-201/README.md` | 无 |
| ATS-203 | S2 | 11 | 11 | 否 | `docs/evidence/ATS-203/README.md` | 无 |
| ATS-204 | S2 | 19 | 19 | 否 | `docs/evidence/ATS-204/README.md` | 无 |
| ATS-206 | S2 | 14 | 14 | 否 | `docs/evidence/ATS-206/README.md` | 无 |
| ATS-207 | S2 | 10 | 10 | 否 | `docs/evidence/ATS-207/README.md` | 无 |
| ATS-209 | S2 | 26 | 26 | 否 | `docs/evidence/ATS-209/README.md` | 无 |
| ATS-211 | S2 | 9 | 9 | 否 | `docs/evidence/ATS-211/README.md` | 无 |
| ATS-212 | S2 | 16 | 16 | 否 | `docs/evidence/ATS-212/README.md` | 无 |
| ATS-213 | S2 | 18 | 18 | 否 | `docs/evidence/ATS-213/README.md` | 无 |
| ATS-214 | S2 | 17 | 17 | 否 | `docs/evidence/ATS-214/README.md` | 无 |
| ATS-215 | S2 | 25 | 25 | 否 | `docs/evidence/ATS-215/README.md` | 无 |
| ATS-301 | S3 | 19 | 19 | 否 | `docs/evidence/ATS-301/README.md` | 无 |
| ATS-302 | S3 | 5 | 5 | 否 | `docs/evidence/ATS-302/01-probe-wdio-service.log` | 无 |
| ATS-305 | S3 | 1 | 1 | 否 | `docs/evidence/ATS-305/ut.log` | 无 |
| ATS-307 | S3 | 11 | 11 | 否 | `docs/evidence/ATS-307/README.md` | 无 |
| ATS-308 | S3 | 14 | 14 | 否 | `docs/evidence/ATS-308/README.md` | 无 |
| ATS-310 | S3 | 8 | 8 | 否 | `docs/evidence/ATS-310/README.md` | 无 |
| ATS-311 | S3 | 3 | 3 | 否 | `docs/evidence/ATS-311/01-probe-trace-locator.log` | 无 |
| ATS-312 | S3 | 7 | 7 | 否 | `docs/evidence/ATS-312/README.md` | 无 |
| ATS-313 | S3 | 6 | 6 | 否 | `docs/evidence/ATS-313/README.md` | 无 |
| ATS-314 | S3 | 8 | 8 | 否 | `docs/evidence/ATS-314/README.md` | 无 |
| ATS-316 | S3 | 2 | 2 | 否 | `docs/evidence/PLATFORM-MATRIX.md` | 无 |
| ATS-317 | S3 | 1 | 1 | 否 | `docs/evidence/ATS-317/ut.log` | 无 |
| ATS-401 | S4 | 11 | 11 | 否 | `docs/evidence/ATS-401/README.md` | 无 |
| ATS-402 | S4 | 29 | 29 | 否 | `docs/evidence/ATS-402/README.md` | 无 |
| ATS-403 | S4 | 19 | 19 | 否 | `docs/evidence/ATS-403/README.md` | 无 |
| ATS-407 | S4 | 9 | 9 | 否 | `docs/evidence/ATS-407/01-probe.log` | 无 |
| ATS-409 | S4 | 5 | 5 | 否 | `docs/evidence/ATS-409/01-probe.log` | 无 |
| ATS-410 | S4 | 6 | 6 | 否 | `docs/evidence/ATS-410/README.md` | 无 |
| ATS-411 | S4 | 11 | 11 | 否 | `docs/evidence/ATS-411/README.md` | 无 |
| ATS-412 | S4 | 10 | 10 | 否 | `docs/evidence/ATS-412/README.md` | 无 |
| ATS-416 | S4 | 6 | 6 | 否 | `docs/evidence/ATS-416/README.md` | 无 |
| ATS-501 | S5 | 6 | 6 | 否 | `docs/evidence/ATS-501/README.md` | 无 |
| ATS-503 | S5 | 1 | 1 | 否 | `docs/evidence/ATS-503/enrollment-reconnect.json` | 无 |
| ATS-504 | S5 | 1 | 1 | 否 | `docs/evidence/ATS-504/worktree-isolation.json` | 无 |
| ATS-505 | S5 | 1 | 1 | 否 | `docs/evidence/ATS-505/ci-backfill.json` | 无 |
| ATS-506 | S5 | 9 | 9 | 否 | `docs/evidence/ATS-506/README.md` | 无 |
| ATS-507 | S5 | 1 | 1 | 否 | `docs/evidence/ATS-507/oidc-rbac.json` | 无 |
| ATS-509 | S5 | 1 | 1 | 否 | `docs/evidence/ATS-509/s3-evidence.json` | 无 |
| ATS-510 | S5 | 1 | 1 | 否 | `docs/evidence/ATS-510/sync-conflict.json` | 无 |
| ATS-511 | S5 | 1 | 1 | 否 | `docs/evidence/ATS-511/ut.log` | 无 |
| ATS-512 | S5 | 12 | 12 | 否 | `docs/evidence/ATS-512/README.md` | 无 |
| ATS-513 | S5 | 1 | 1 | 否 | `docs/evidence/ATS-513/team-console.json` | 无 |
| ATS-514 | S5 | 1 | 1 | 否 | `docs/evidence/ATS-514/exploration-poc.json` | 无 |
| ATS-517 | S5 | 1 | 1 | 否 | `docs/evidence/ATS-517/upgrade-rollback.json` | 无 |
| ATS-601 | S6 | 13 | 13 | 否 | `docs/evidence/ATS-601/README.md` | 无 |
| ATS-602 | S6 | 14 | 14 | 否 | `docs/evidence/ATS-602/README.md` | 无 |
| ATS-606 | S6 | 10 | 10 | 否 | `docs/evidence/ATS-606/README.md` | 无 |
