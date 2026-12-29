# ATS-DD-080 v0.3.0 版本基线（ATS-319｜S3 / v0.3.0｜质量门）

- 文档 ID: ATS-DD-080
- 对应 WBS: ATS-319（S3 / v0.3.0 / 质量门 / QA）
- 验收原文: 「更新要件/设计/RTM/发行说明；新实体、API、测试 ID 和证据规则在 docs/ 可追踪」
- 前置: ATS-318（`docs/evidence/ATS-318/st-dual-engine.json`，4/4 PASS）
- 口径: 仅登记本机有真实源码与实测证据支撑的实体、API、测试 ID 和证据规则；不把未实测项写成 PASS。

---

## 1. 新实体与契约（v0.3.0）

| 契约 / 实体 | 实现 | 设计 / 说明 | 实测证据 |
|---|---|---|---|
| `ai-engine-evidence/v1`（run / attempt / evidence） | `server/engines/{contract,model,store,handler}.mjs` | `docs/74-DEV-WBS-2026-12-W12.md` | ATS-304 UT 4/4 + Bridge IT 6/6 |
| `ai-execution-state/v1`（retry 归属、失败分类、取消状态机） | `server/engines/state-machine.mjs` | `docs/76-ATS305-317-EXECUTION-STATE.md` | `tests/ats305-state-machine.test.mjs` 4/4 |
| `ai-adapter-fault-injection/v1` | `tests/ats317-fault-injection.test.mjs` | `docs/76-ATS305-317-EXECUTION-STATE.md` | UT 5/5 |
| `ai-wdio-tauri-adapter/v1` | `server/adapters/wdio-tauri.mjs`, `examples/wdio-tauri/` | `docs/78-ATS302-WDIO-TAURI-ADAPTER.md` | 探针 4/4；`docs/evidence/ATS-303/wdio-real-tauri.json` |
| `ai-trace-source-locator/v1` | `server/engines/trace-locator.mjs` | `docs/79-ATS311-TRACE-LOCATOR.md` | 真 Chromium 探针 7/7；UT 3/3 |
| `ai-test-studio/release-bundle/1` | `tools/build_release_bundle.mjs` | `docs/74-DEV-WBS-2026-12-W12.md` | SPDX 2.3 + 确定性 ZIP + `--verify` OK |
| `ai-test-studio/platform-matrix/1` | `tools/probe_platform_matrix.mjs` | `docs/evidence/PLATFORM-MATRIX.md` | Windows 实测；macOS/Linux 明确未验证 |
| `ai-test-studio/evidence-archive/1` | `tools/ats109-probes/verify-archive-chain.mjs` | `docs/75-ATS109-EVIDENCE-CHAIN.md` | 36 文件 SHA-256 逐一复算一致 |
| `ai-test-studio/ats303-win-tauri-smoke/1` | `tools/ats303-probes/st-win-tauri.mjs` | `docs/72-TAURI-DESKTOP-TMS.md` | `docs/evidence/ATS-303/st-win-tauri.json` 8/8 |
| `ai-test-studio/ats306-win-recovery/1` | `tools/ats306-probes/st-win-recovery.mjs` | `src-tauri/src/job.rs` | `docs/evidence/ATS-306/st-win-recovery.json` 4/4 |
| `ai-test-studio/ats318-dual-engine-st/1` | `tools/ats318-probes/st-dual-engine.mjs` | 本文件 §4 | `docs/evidence/ATS-318/st-dual-engine.json` 4/4 |

## 2. 新增 API 面（均在 `X-ATS-Token` 闸门之后）

| API | 来源 | 证据 |
|---|---|---|
| `/api/engines/contract` | `server/index.mjs` → `server/engines/handler.mjs` | ATS-304 IT 6/6；发行包 `--verify` 清单 |
| `/api/tms/{state,audit,matrix,readiness,trend,export,import,cases,plans,defects}` | `server/tms/handler.mjs` | `docs/73-SELF-TEST-SUITE.md`；零失败全量自测 |
| `/api/source/review` + `PUT /api/projects/:id/source` 审查令牌门禁 | `server/index.mjs`, `apps/studio/public/fallback.html` | `docs/evidence/ATS-114/st-win-e2e.json` ST-005 |
| `/api/traceability` 一致性与血缘查询 | `server/index.mjs` → `server/traceability/{builder,query}.mjs` | `docs/evidence/ATS-318/st-dual-engine.json` |

## 3. 新增测试 ID 与执行入口

- 单测 / 集成：`tests/ats304-*.test.mjs`、`tests/ats305-state-machine.test.mjs`、`tests/ats317-fault-injection.test.mjs`、`tests/ats302-wdio-adapter.test.mjs`、`tests/ats311-trace-locator.test.mjs`、`tests/project-self-test-suite.test.mjs`。
- 真机探针：`tools/ats109-probes/`、`tools/ats302-probes/probe-wdio-service.mjs`、`tools/ats311-probes/probe-trace-locator.mjs`、`tools/ats114-probes/st-win-e2e{,-ext}.mjs`、`tools/ats303-probes/{st-win-tauri,wdio-real-tauri}.mjs`、`tools/ats306-probes/st-win-recovery.mjs`、`tools/ats318-probes/st-dual-engine.mjs`。
- 全量自测：`tools/self-test/{generate,run,merge-shards}.mjs`（16 分片合流，3235 用例 / 0 失败 / 41 跳过）。
- 系统测试矩阵：`docs/09-ST-TEST-DESIGN.md`（ST-001~024 中 21/24 PASS；余 ST-013/014/020 为真实环境阻断，保持 PENDING）。

## 4. 证据规则

1. 所有写操作需显式人工 `actor`；`autoCommit`/`autoMerge`/`autoApprove`/`autoRelease`/`release`/`bypass`/`forcePass` 恒拒。
2. 证据清单由 `SHA-256` 逐文件复算；`.quality/docs/**` 与 `.quality/test-design/**` 的 `Source-SHA256` 必须与 HEAD LF blob 一致。
3. 每一个 PASS 结论必须指向可复跑命令与落盘 JSON；物理断网、跨主机 LAN、macOS/Linux 实机、Docker/WSL、云端 OIDC/RBAC/S3、签名证书与试点 UAT 未取得环境时如实标注阻断，不得伪造 PASS。
4. 图谱「没有死链」按 `/api/traceability` 的 `orphanEdge=0`、`danglingTest=0`、`danglingAnchor=0` 判定；目录声明 PASS 但树内无实现脚本的历史债务（当前 88 项）单独如实记录，不冒充死链为零以外的结论。
5. 默认端口位置由 `docs/16-BASELINE-ADR.md` §3.1 与 `tools/ats101-probes/scenario-d-port-audit.mjs` 守护；每次收口均需 `RESULT: OK`。

## 5. 发行说明口径（v0.3.0）

- 已实测：Windows 11 真 Chromium E2E、真 MSVC Tauri EXE + WebView2 + WDIO CrabNebula 会话、崩溃 Job Object 回收与 TMS 历史恢复、双引擎图谱无死链、Next.js 静态构建、确定性发行包。
- 未验证 / 阻断：macOS 与 Linux 实机（Windows 矩阵明确标注）、ST-013 物理断网、ST-014 同 LAN 他机、Docker/WSL（本机 `wsl.exe -l -v --all` 超时导致 Docker Desktop 引擎无法启动）、远程 Runner、云端 OIDC/RBAC/S3、代码签名与试点 UAT。
