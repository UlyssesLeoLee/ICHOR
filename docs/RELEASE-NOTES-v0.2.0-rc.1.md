# AI Test Studio v0.2.0-rc.1 发行说明（候选发布版 · 未封板）

- 契约：`ai-test-studio/release-bundle/1`
- 源码锚点：`ff4628ba`（确定性 ZIP 从该 HEAD 文件树生成）
- 性质：**Release Candidate / 未封板（NOT_SEALED）**。不是正式验收版；`v0.1.1` 封板判定仍为 `NOT_SEALED`（见 `docs/evidence/ATS-116/v011-seal-decision.md`）。

## 1 · 已交付工件

| 工件 | 实测状态 | 证据 |
|---|---|---|
| 确定性发行 ZIP `docs/evidence/RELEASE/ai-test-studio-v0.2.0-rc.1.zip` | 13,070,316 字节 / 2331 条目；固定时间戳可复现；SHA-256 `b4a580c9703fd69d19c1847e28ff59ca9f82cce79a608fcd033ffc0364235e56` | `docs/evidence/RELEASE/manifest.json` |
| SPDX 2.3 SBOM | 96 包，许可已知 96/96 | `docs/evidence/RELEASE/sbom.spdx.json` |
| 干净目录解压启动 | `/api/health` 返回 `version=0.2.0-rc.1`；6 项契约端点与 `fallback.html` 全部 200 | `docs/evidence/RELEASE/verify-log.txt` |
| Windows 升级/回滚链（Ed25519 清单核心 + 篡改负控） | 7/7 PASS | `docs/evidence/ATS-517/upgrade-rollback.json` |
| MSVC 链接 Tauri 2 Windows EXE（未签名） | 已构建并通过冷启动与 WebView2 冒烟（9/9） | `docs/evidence/ATS-303/` |

## 2 · 本版本主要变更

- 版本单一来源：`package.json`、`src-tauri/tauri.conf.json` 与 `/api/health` 统一为 `0.2.0-rc.1`；发行 ZIP / SBOM 名称随版本派生；升级回滚探针改从发行清单读取 ZIP。
- 治理与签字门禁加固：统一署名/占位符校验、实名豁免原文与 SHA-256 入账、`environmentEvidence` 按 WBS 探针产物白名单核对 `CHECKSUMS.sha256`、ATS-203/308/403 基线失败处置强制项、分片合流 HEAD 锚点校验。
- 全量自测：3264 用例 / 3253 PASS / 0 FAIL / 11 skipped（11 项为 Android `adb` 缺失导致，如实保留）；ATS-301 门禁 OK；`CHECKSUMS.sha256` 2332 条目校验 OK；74 项证据审计 clean。

## 3 · 未验证与未封板边界（如实声明，不外推）

- WBS：95 行任务零未开始、零剩余人日，但 **74 项仍为「待审核」**，未取得逐项人工签字；`factorySignoff=PENDING_HUMAN`。
- ST 基线：24 行，PASS 21；**ST-013 物理断网、ST-014 同 LAN 他机、ST-020 macOS/Linux 实机为 PENDING**，v0.1.1 判定 `NOT_SEALED`。
- Docker/WSL：当前会话 `com.docker.service Stopped Manual`、npipe 不可达、未提权且无 WSL 发行版，未验证。
- 真实外部 IdP / S3 / GitHub Actions Runner / 生产多租户、Windows Authenticode 与 macOS/Linux 代码签名证书、试点 UAT 与最终出厂签字均未取得授权环境证据或具名风险豁免。
- Windows EXE 为**未签名构建**；macOS / Linux 安装与升级/回滚未构建、未验证；自动更新通道未部署（见 `docs/82-ATS517-RELEASE-RUNBOOK.md`）。

## 4 · 使用与验证

1. 校验 `ai-test-studio-v0.2.0-rc.1.zip` 的 SHA-256 与上表一致。
2. 解压后以 `node server/index.mjs` 启动（备用端口由 `ATS_PORT` 指定），请求 `/api/health` 确认 `version=0.2.0-rc.1`。
3. 复现验证：`node tools/build_release_bundle.mjs --verify`、`bash tools/ats301-probes/check-ats301-gate.sh`、`python tools/verify_checksums.py`。
4. 升级/回滚按 `docs/82-ATS517-RELEASE-RUNBOOK.md` §2 人工执行；无真实代码签名链时不得将其视为已签名安装。
