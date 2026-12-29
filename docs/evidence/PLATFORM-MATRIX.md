# ATS-316 · 平台兼容矩阵（ai-test-studio/platform-matrix/1）

- 宿主实测：`win32` / `x64` / release `10.0.26300` / Node `v22.23.4`
- 探测时间：2026-12-29T13:22:38.985Z
- 可复算摘要（canonicalJson + SHA-256）：`d7bec0c2f54d1c8ec9c97c182074fb8f1229a96728f629dd00cc04729c7ec634`
- 只读探测：不启动 Docker、不调用 wsl.exe、不安装依赖、不访问网络、不含任何端口字面量。

## 1 · Windows 本机实测能力

| 能力 | 状态 | 实测结果 |
| --- | --- | --- |
| bridgeNode | 已实测 | Node v22.23.4 on win32/x64 |
| localTms | 已实测 | ai-test-tms/v1 local-first persistence and HTTP routes |
| engineEvidenceAdapter | 已实测 | ai-engine-evidence/v1 Playwright+WDIO contract adapter |
| comic3dUi | 已实测 | localized Three.js 0.188 WebGL toon rendering |
| tauriDesktopShell | 仅源码 | Tauri 2 Windows shell source + Rust handshake test; real EXE/Window IPC not exercised by this probe |
| playwrightCli | 未安装/不可用 | @playwright/test not installed locally |
| wdioTauriDriver | 未安装/不可用 | @wdio/cli not installed locally |
| wsl | 存在但被策略阻断 | wsl.exe detected but never invoked (read-only policy) |
| dockerDaemon | 未安装/不可用 | daemonUnavailable; wslBlockedByPolicy |
| webview2Runtime | 未探测（策略阻断） | registry probe blocked by host command policy; WebView2 runtime not verified by this tool |

## 2 · 工具链版本

| 工具 | 版本 | 状态 | 探测明细 |
| --- | --- | --- | --- |
| node | 22.23.4 | 已实测 | v22.23.4 |
| npm | - | 未安装/不可用 | EINVAL |
| git | 2.55.0.windows | 已实测 | version 2.55.0.windows |
| python | 3.13.14 | 已实测 | Python 3.13.14 |
| rustc | 1.100.1 | 已实测 | rustc 1.100.1 |
| cargo | 1.100.1 | 已实测 | cargo 1.100.1 |
| docker | 29.9.2 | 已实测 | version 29.9.2 |
| playwright | - | 未安装/不可用 | @playwright/test not installed locally |
| wdio | - | 未安装/不可用 | @wdio/cli not installed locally |
| three | - | 未安装/不可用 | three not installed locally |

## 3 · 其他平台（明确未验证）

| 平台 | 状态 | 说明 |
| --- | --- | --- |
| macOS (darwin) | 未验证 | 本机非 macOS；不将 Windows 结果外推 |
| Linux | 未验证 | 本机非 Linux；Docker 守护进程与 wsl.exe 不可用 |

## 4 · 诚实边界

- 本矩阵仅代表上述单台 Windows 主机在探测时刻的真实状态；跨机器、跨 OS 与 CI runner 均需另行实测。
- `playwrightCli` / `wdioTauriDriver` 标记为 absent 时，真浏览器 ST 与 WDIO Tauri 原生驱动仍属阻断，不视为通过。
- WebView2 运行时探测受宿主命令策略阻断（未探测），不代表 Tauri EXE 已构建、签名或完成窗口 IPC 实测。
- Docker 管道不可达时，真实容器隔离、WSL 执行与远程 Runner 均未验证。
