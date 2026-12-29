# 78 · ATS-302 WebdriverIO Tauri Service 配置与 Runner 原型

- 契约：`ai-wdio-tauri-adapter/v1`
- 证据：`docs/evidence/ATS-302/{01-probe-wdio-service.log,probe-wdio-service.json,ut.log}`
- 核心：`server/adapters/wdio-tauri.mjs`（纯核心，仅 `node:crypto`）
- 原型：`examples/wdio-tauri/{wdio.conf.mjs,specs/smoke.spec.mjs}`
- 探针：`tools/ats302-probes/probe-wdio-service.mjs`

## 1 · 真实版本兼容实测

本机一次安装并用真实 CLI/模块实测：

| 组件 | 版本 | 实测 |
| --- | --- | --- |
| Node.js | `v22.23.4` | 满足 `@wdio/tauri-service` engines `>=22.23.4 <23` |
| `@wdio/cli` | `10.2.0` | `wdio --version` 输出一致 |
| `@wdio/local-runner` | `10.2.0` | local runner 可加载 |
| `@wdio/tauri-service` | `2.0.0` | 模块导出 `launcher`/`startWdioSession`/`createTauriCapabilities` 等 |
| `@wdio/tauri-plugin` | `2.0.0` | 与服务 2.x 兼容 |

## 2 · 适配器契约与负控

- `checkCompatibility`：semver 主版本矩阵（WDIO 9/10、service 2.x、plugin 可选 2.x），输出可复算摘要。
- `buildTauriConfig`：以注入的 `application` 构建 `tauri:options`、禁止默认绝对路径、要求具名人类 `actor`、禁用自动动作，`autoPassOnMissingDriver = false`。
- `classifyRunnerFailure`：分类 `binary` / `config` / `driver` / `protocol` / `unknown`，保证失败原因可见。
- **真实负控**：`WDIO_TAURI_APP` 指向不存在二进制时，WDIO CLI 退出码 1，服务日志明确输出 `Failed to spawn Tauri app ... ENOENT. Ensure the application ...`，分类为 `binary`，绝不静默通过或自动标绿。
- 实测：真实探针 **4/4 PASS**，纯核心 UT **3/3 PASS**。

## 3 · 诚实边界

- 本项证明本地服务版本兼容、Runner 配置原型与失败错误暴露；**未构建或启动真实 Tauri EXE，未验证 Windows 原生窗口/IPC/驱动会话**（ATS-303/306/318 仍待审核或未开始）。
- 工具链通过 `npm install --no-save --no-package-lock` 安装于被忽略的 `node_modules/`，不改 `package.json`、`package-lock.json` 或依赖清单。
