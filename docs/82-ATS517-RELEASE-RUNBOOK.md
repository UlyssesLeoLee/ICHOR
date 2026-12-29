# 82 · ATS-517 多平台安装签名、升级、回滚与运行手册

- 契约：`ai-release-runbook/v1`
- 适用范围：Windows 11 x64（已实测构建）；macOS / Linux（**未验证**，不宣称可安装）

## 1 · 已实测工件

| 工件 | 实测状态 | 证据 |
| --- | --- | --- |
| MSVC 链接的 Tauri 2 Windows EXE | 已构建并通过 5 次连续冷启动、WebView2 窗口/IPC/点击冒烟（9/9） | `docs/evidence/ATS-303/`，`src-tauri/target/release/` |
| 确定性发行 ZIP 与 SPDX 2.3 SBOM | 96 包许可已知、两次构建字节一致、干净目录解压启动通过 | `docs/evidence/RELEASE/{manifest.json,sbom.spdx.json,verify-log.txt}` |
| Windows 升级/回滚与校验链 | 由 `tools/ats517-probes/upgrade-rollback.mjs` 在隔离目录实测 | `docs/evidence/ATS-517/upgrade-rollback.json` |

## 2 · Windows 升级与回滚流程（人工执行清单）

1. **预检**：记录当前版本清单（`version`, `zipSha256`, `exeSha256`, `signedBy`）并复制到 `backup/<version>/`。
2. **下载与验签**：校验新 ZIP 的 SHA-256 与发布清单一致；若存在 Authenticode/目录签名，须在本机验证签名链与时间戳，再执行安装。
3. **升级**：停掉运行中的桌面壳与 Bridge，替换 `app/` 与 `server/` 目录，写入新清单；启动后检查 `/api/health`、`/api/tms/contract`、`/team.html` 与 WebView2 窗口 IPC。
4. **回滚触发条件**：启动失败、健康检查非 200、WebView2 加载错误或 Bridge 端口握手超时。
5. **回滚**：从 `backup/<version>/` 还原目录与清单，重新启动并复验 `/api/health` 与窗口 IPC；保留失败版本包与审计记录，不自动删除。

## 3 · 签名与未验证边界（如实记录）

- **真实代码签名证书**：本机无 EV/Standard Authenticode 证书，Windows EXE 当前为**未签名构建**；`upgrade-rollback.mjs` 只验证清单的 Ed25519 签名核心与篡改负控，不冒充真实代码签名。
- **macOS**：未构建、未签名（需 Apple Developer ID + notarization）、未实测升级/回滚。
- **Linux**：未打包（deb/AppImage）、未签名、未实测。
- **自动更新通道**：未部署；升级/回滚为人工执行流程，不自动替换正在运行的基线仓库。

## 4 · 与质量门的关系

本手册与 `docs/80-ATS319-V030-BASELINE.md`、`docs/81-S5-LOCAL-STACK.md` 一同作为 ATS-517 的设计与证据入口；未验证平台明确列在 WBS 备注与发行说明中，不以 Windows 实机结果外推。
