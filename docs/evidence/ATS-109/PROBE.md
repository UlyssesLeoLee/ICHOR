# ATS-109 Playwright CLI 与 Reporter/Trace/截图/视频归档链路探针（W3 波次1 泳道F）

- 分支：`agent/w3/mobile`｜探针锚点：`86ec6c9`
- 脚本：`tools/ats109-probes/probe-reporter.mjs`（幂等；只读被探针源码；不安装、不下载、不写仓库树）
- 日志：`01-probe-reporter.log`（头部带 commit/node/platform）
- 口径：只承诺探针，不承诺实施；不翻转任何 WBS 状态；环境缺失记「未验证+原因+复现步骤」，不宣称通过（NFR-013）。

## 结论总览

**本机（win32 x64，Windows_NT 10.0.26300，node v22.23.4）Playwright 运行链路 4/5 项未验证；唯一 PASS 是浏览器注册表在位。**

| 项 | 判定 | 依据 |
|---|---|---|
| 1. 局部 CLI（仓库根 + 两个夹具） | **未验证** | 三处均无 node_modules，三个候选 cli.js 全不存在 |
| 2. 全局 / npx | **未验证** | playwright 不在 PATH；`npx --no-install playwright --version` 失败（missing packages，--no-install 禁止下载，实测输出见日志 §2） |
| 3. 浏览器注册表 | **通过（只读核对）** | `%LOCALAPPDATA%/ms-playwright` 在位：chromium-1194/1243/1248/1254、chromium_headless_shell 同四版、ffmpeg、winldd 均有 INSTALLATION_COMPLETE |
| 4. preflight + --help 实测 | **未验证** | 夹具 preflight 报 `PLAYWRIGHT_NOT_INSTALLED_RUN_NPM_INSTALL_IN_PROJECT`，无法实测已安装 CLI 的选项面 |
| 5. Reporter/Trace/截图/视频真实归档链路 | **未验证** | 条件实测未触发（无局部 CLI）；现状只读核对见下 |

**关键区分**：浏览器二进制在位（§3 PASS）**不等于**运行链路可用——CLI 缺失，
preflight 在 cli 一步即失败。历史证据 `docs/evidence/ATS-107/10-real-browser-it.log`
的真实浏览器实测来自另一台机器，不构成本机能力。

## 归档链路现状（只读核对，非实测）

- 参数契约：`buildPlaywrightArgs` 只传**已安装 CLI 声明**的选项（B-01 教训：
  `--screenshot`/`--video` 不是 `playwright test` 的选项）；演示向量见日志 §5：
  `--reporter=line,json,html --output <abs>/results --trace on --workers 1`。
- 夹具配置（`examples/real-browser-fixture/playwright.config.ts`）未显式声明
  reporter/screenshot/video/trace：trace 由 Bridge 的 `--trace on` 开启；
  截图/视频须由配置 `use.screenshot`/`use.video` 声明，未配置不产出是引擎默认行为。
- 探针内置**条件实测**路径：preflight 全绿且局部 CLI 在位时自动把夹具真跑进
  `os.tmpdir()` 临时目录并清点 report.json/trace/截图/视频。本机条件不满足，未触发。

## 复现步骤

1. `cd examples/real-browser-fixture && npm ci`（lockfile 已入库，钉死 @playwright/test 1.65.0）；
2. `npx playwright install chromium`（本机注册表已有 chromium，版本须与 CLI 匹配，缺则补装）；
3. 重跑 `node tools/ats109-probes/probe-reporter.mjs`（条件实测自动触发）；
4. 如需截图/视频归档实测：在夹具配置 `use` 中声明 `screenshot: 'on'`、`video: 'on'` 后重跑。

## 对波次2 的输入

- 实施 Reporter/Trace 相关任务前必须先在本机补齐夹具依赖（npm ci），否则一切
  「真实归档」声明都只能是未验证。
- 浏览器注册表已有多版 chromium，补装成本低；瓶颈只在项目局部 CLI（FR-009：
  平台不下载 CLI，全局/npx 可用也不改变运行链路）。