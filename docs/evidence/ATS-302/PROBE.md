# ATS-302 WDIO/Tauri Service 工具链探针（W2.4.2）

- 分支：`agent/w2/probes`｜探针锚点：`49c96a0`
- 采集：`bash tools/probes-w24/collect-evidence.sh`｜日志：`01-probe-wdio.log`（头部带 commit/node/platform）
- 脚本：`tools/ats302-probes/probe-wdio.mjs`（幂等，只读检查+内存断言；`npx` 用 `--no-install`，绝不联网安装）
- 口径：只承诺探针，不承诺实施；不翻转任何 WBS 状态。

## 结论总览

**本机 WDIO/Tauri Service 工具链缺失：版本兼容与 driver 实测记「未验证」；「失败时暴露具体错误而非静默回退」在适配器层面实测通过。** 按 W2.4.2 的口径，工具链缺失 ⇒ 不进入实施承诺，先补环境。

| 项 | 结论 | 关键证据（01-probe-wdio.log） |
|---|---|---|
| 1. package.json / node_modules 依赖 | **未验证（缺失如实记录）** | `package.json` 无任何 dependencies/devDependencies 段；本 worktree 无 `node_modules`；适配器 CLI 候选路径（`node_modules/@wdio/cli/bin/wdio.js` 等）均不存在 |
| 2. `npx wdio --version` | **未验证（不可用）** | `npx --no-install wdio --version` 退出码 1：`npx canceled due to missing packages ... ["wdio@10.2.0"]`；全局 `where wdio` 亦无 |
| 3. Tauri Service / tauri-driver | **未验证（不完整）** | cargo 1.99.1 可用；`tauri-driver` 未安装；`wdio-tauri-service` 包不在 node_modules |
| 3+. WebDriver driver | **未验证（缺失）** | `probeWebDriver()` 未找到 chromedriver（已查 `CHROMEDRIVER_PATH`、项目 `.bin`、WDIO 缓存目录） |
| 4. 无静默回退 | **通过** | 缺 CLI 时 `capabilities()` 把 14 项能力全部报不支持且逐条带理由；`start()` 显式抛 `WDIO_NOT_INSTALLED_RUN_NPM_INSTALL_IN_PROJECT`，不回退到 Playwright/浏览器 |

注：ATS-301 的历史 WDIO 实测（`@wdio/cli` 10.1.0 + 真实 Chrome，见 `server/adapters/wdio.mjs` 头注与 `docs/evidence/ATS-301/`）是在**被测项目内**安装依赖后做的，不构成本 worktree 的现时工具链能力。

## 未验证项的原因与复现步骤

- **原因**：本 worktree 未执行 `npm ci`，仓库自身不携带 WDIO 依赖；全局无 wdio/tauri-driver/chromedriver；探针不联网安装、不改动 `package.json`。
- **复现步骤**：
  1. `npm ci`；
  2. 在一个夹具项目内 `npm i -D @wdio/cli @wdio/local-runner @wdio/mocha-framework @wdio/json-reporter`，`npx wdio --version` 记录版本；
  3. `cargo install tauri-driver --locked`；夹具项目 `npm i -D wdio-tauri-service`，核对与 `@wdio/cli` 主版本的兼容矩阵；
  4. 构建 Tauri 应用后以 tauri-driver 起 WebDriver 会话跑一条最小 spec；浏览器路径按 `tools/ats301-probes/wdio-ground-truth.mjs` 的方式重跑 ground truth；
  5. 失败时记录具体配置/driver 错误原文，不得静默回退。

## 对 W3 的建议

- **被环境阻断**：ATS-302 的版本兼容/driver 实测需先完成上述环境准备，才能进入实施。
- 可先行的部分：适配器「无静默回退」契约已实测成立，W3 实施可直接以它为负控基线（去掉显式拒绝必须变红）。
- 能力矩阵已声明缺 HTML reporter 与 trace（`server/adapters/wdio.mjs` 的 `htmlReport`/`trace` 均带理由报不支持），实施范围不得先承诺再补。