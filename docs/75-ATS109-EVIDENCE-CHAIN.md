# 75 · ATS-109 真实 Reporter/Trace/截图/视频归档链复核

- 契约：`ai-test-studio/evidence-archive/1`
- 基线：W12 HEAD `f06559db`；本机真实 `@playwright/test` 1.65.0（夹具）与 1.64.1（根 CLI 注入）
- 证据：`docs/evidence/ATS-109/{probe-reporter-after-cli.log,02-verify-archive-chain.log,archive-manifest.json}`
- 验证脚本：`tools/ats109-probes/verify-archive-chain.mjs`

## 1 · 真实浏览器条件实测

解除本机 Playwright CLI 阻断后（`npm ci` 于 `examples/real-browser-fixture`），ATS-109 探针由 2/5 未验证转为 **5/5 PASS**：

1. `1-local-cli`：仓库根与夹具局部 CLI 在位
2. `2-global-npx`：`npx playwright` 可用
3. `3-browsers`：本机浏览器注册表已装 `chromium-1254`、`chromium_headless_shell-1254`、`ffmpeg-1013`、`winldd-1007`
4. `4-preflight`：夹具 preflight 全绿且 `--help` 实测声明 47 个选项
5. `5-archive-chain`：条件实测触发（1 PASS + 1 FAIL，预期 exit=1），`report.json` 落盘、trace zip 2 个

## 2 · 归档链与 SHA-256 清单复算

`tools/ats109-probes/verify-archive-chain.mjs` 在真实 Chromium 上执行派生夹具（json+html reporter、trace on、screenshot=only-on-failure、video=retain-on-failure），逐项实测：

| 验收项 | 实测结果 |
| --- | --- |
| PASS/FAIL 可定位 | `report.json` 中 `passed=1`、`failed=1` |
| Reporter 工件 | `report.json` ×1、HTML 报告 ×25 |
| Trace | 4 个 trace zip |
| 截图 | 2 张 PNG |
| 视频 | 2 段 WebM |
| manifest SHA-256 | 36 个文件逐条从磁盘重算一致，`RESULT: OK` |

同批复跑真实浏览器相关自动化测试：`tests/ats107-real-browser-it.test.mjs` 3/3、`tests/preflight-it.test.mjs` 9/9、ATS-203 三项合计 28/28（均使用真实 CLI，非 mock）。

## 3 · 诚实边界

- 本项证明归档链与清单可复算，不代表 v0.1.1 全量 ST-001~024 已执行（ATS-114 仍待审核）。
- 真实浏览器截图/视频依赖 CLI 配置；未修改产品默认配置，派生夹具仅用于证据采集。
- 依赖通过 `npm ci` 安装于被忽略的 `examples/*/node_modules/`，不进入 `CHECKSUMS.sha256` 或依赖清单。
