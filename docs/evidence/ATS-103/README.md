# ATS-103 证据索引（README，W3 治理补写）

> 本 README由 W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`），
> 作为复核入口。**全部数字摘自本目录既有日志实测输出，未新增任何测试**。

## 交付物概述

Next.js 16 静态导出构建、路由与 API 代理验证：`apps/studio` 静态导出（`out/` 含 index/404/_next 资产、无服务端 API 输出）、
导出页与 127.0.0.1 Bridge 的会话/项目/运行操作实测、真实 headless Chromium UI 冒烟（含跨源白名单与非默认端口负控）。

## commit 锚点（日志头实测）

- 主采集：`83179cc2de12f4e63b9b28cf07db82def4532399`（01~09，2026-11-09，node v22.23.4 / npm 10.9.9）。
- R4 复核：分支克隆 `cdb2d600bcb6267afa00e17c9a0ff26fecff60e6`（10 号 ×2）、dev 克隆 `31fb8fd8c46f955c581b4699139646c903171858`（11 号 ×2），CRLF/LF 各一份。

## 日志索引（15 份）

| 日志 | 命令 | 实测结果 |
|---|---|---|
| `01-export-and-proxy-verification.log` | `node tools/ats103-probes/verify-export-and-proxy.mjs` | RESULT: OK -- 25/25 checks passed |
| `02-next-static-export-build.log` | `npm --prefix apps/studio ci && … run build` | 静态导出构建成功 |
| `03-npm-test-regression.log` | `npm test`（两次） | tests 1646 / pass 1626 / fail 0（含 skip；两次一致） |
| `04-wbs-updater-regression.log` | `python tools/test_wbs_common.py` + check-wbs-updaters | 31 个更新器共存、幂等，RESULT: OK |
| `05-ui-smoke-browser.log` | `node tools/ats103-probes/ui-smoke.mjs` | RESULT: OK -- 8/8 checks passed |
| `05b-ui-smoke-cross-origin.log` | ui-smoke --page-origin（白名单跨源） | RESULT: OK -- 8/8 |
| `05c-ui-smoke-non-default-port.log` | ui-smoke --port（非默认端口负控） | RESULT: FAILED -- 3/8（**预期红**：UI 只连默认端口（ATS_PORT），非默认端口下必须失败） |
| `06-mutation-evidence.log` | `bash tools/ats103-probes/mutation-evidence.sh` | 变异后对应检查变红（负控有效） |
| `07-port-audit.log` | `node tools/ats101-probes/scenario-d-port-audit.mjs` | RESULT: OK（硬编码端口全部登记于 16 §3.1） |
| `08-adr-citations.log` | `python tools/check_adr_citations.py` | RESULT: OK |
| `09-ci-build-gate.log` | `node tools/ci_build_gate.mjs` | 8 步门禁通过 |
| `10-r4-branch-clone-verification-{crlf,lf}.log` | R4 分支克隆复验（cdb2d60） | 各 RESULT: OK（25/25、8/8 等） |
| `11-r4-dev-clone-verification-{crlf,lf}.log` | R4 dev 克隆复验（31fb8fd） | 各 RESULT: OK（同上） |

## 缺什么证据 / 未验证项（如实）

- 05c 的 FAILED 是**设计内负控**（非默认端口下真实 UI 不可用），不是缺陷；复核勿误判。
- 证据采集于交付期与 R4 复核期，**未在当前 dev 树复跑**；UI 冒烟需真实 Chromium 与依赖安装，超出治理边界。
- 03 号全量回归为交付期数字（1646 项），与当前树的全量口径（见 `docs/evidence/BASELINE-FAILURES.md`）不可直接混用。