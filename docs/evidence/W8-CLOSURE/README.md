# W8 最终收口证据（ATS-415 + ATS-417）

- 基线：`6afb208`（W7 收口与 ATS-415 接线推送）；两条泳道 `agent/w8/isolation-policy`、`agent/w8/adversarial-st` 均 rebase→merge 进 `dev`，`wbs_common.py` MARKERS 冲突由集成者保留 `【ATS-415】` 与 `【ATS-417】` 及全部历史标记。
- Bridge 接线：`server/index.mjs` 会话 token 闸门后挂 `createIsolationPolicyHandler({probe:probeHostCapabilities,runners:{}})` 与 `createAdversarialStHandler()`；`tools/fix_baseline_adr_refs.py` 重定位 ADR 行号。
- **集成侧修复一处真实缺陷**：初版 `server/index.mjs` 从 `../tools/ats415-probes/host-capabilities.mjs` 跨目录导入宿主能力探测，导致把 `server/` 复制到隔离目录运行的 ATS-211 M3a 无法启动桥。修复为 `server/ai/host-capabilities.mjs`（`server/` 自包含、不越界导入 `tools/`），`tools/ats415-probes/host-capabilities.mjs` 改为单源 re-export，且探测模块置于 `server/ai/isolation/` 之外以保持该纯内存核心静态守护（禁 `node:fs`）有效。修复后 M3a 6/6 绿。
- 证据清单（全部真实命令产出，头部含 commit 锚点、node/platform）：
  - `01-ats301-gate.log`：ATS-301 门禁三项 OK（`RESULT: OK`）。
  - `02-wbs-updater-targeted.log`：原生 Python 双向顺序/SHEET2 摘要一致、`【ATS-415】`/`【ATS-417】` 等五标记各一次、幂等 PASS。
  - `03-targeted-regression.log`：定向非变异 `221 / 221 pass / 0 fail`。
  - `03b-w8-mutation.log`：ATS-415 M1–M10、ATS-417 M1–M10、ATS-409 M1–M12、ATS-416 M1–M13 红绿成对负控 `47 / 47`。
  - `04-w8-integration.log`：真实 Bridge 接线回归 `9 / 9` × 3 连续全绿（默认端口 `ATS_PORT`，`freePort()` + `ATS_DATA_DIR` 隔离，无硬编码端口；bypass/force-local/release 恒 403，未完成 observed 不自动通过）。
  - `05-full-regression-c2-isolated.log` 与 `05b-full-regression-c2-fixed.log`：修复前 `3133 / 3072 pass / 6 fail / 55 skipped`，修复跨目录导入后 `3133 / 3073 pass / 5 fail / 55 skipped`；剩余 5 项为 1 项 `ats113-bridge-it` 安全删除批量阈值与 4 项 ATS-203 `PLAYWRIGHT_NOT_INSTALLED`。
  - `06-targeted-reruns.log`：逐文件复跑：`ats113-bridge-it` 9/9 绿（阈值 flake）、`ats211-mutation` 修复后 6/6 绿、`ats203-regression-dataset` 7 pass / 4 fail 全为 `PLAYWRIGHT_NOT_INSTALLED`。真实缺陷 0。
- WBS：`tools/update_wbs_ats415.py` 与 `tools/update_wbs_ats417.py` 均从已提交日志读数字，写 `待审核` / `1` / `0`，T 列 `【ATS-415】`、`【ATS-417】`；工作簿 95 行 = 17 已完成 / 50 待审核 / 28 未开始，剩余 161 人日，完成率 67.86%。
- 泳道内证据：`docs/evidence/ATS-415/`（探针 8/8、UT 9、IT 4、负控 10、静态守护 POSITIVE 0 / INJECT 1）与 `docs/evidence/ATS-417/`（27 项真实已知问题场景 27/27、UT 12、ST 27/27 RTM 27/27、负控 11、发布守护 POSITIVE 0 / INJECT 1）。
- 诚实边界：真浏览器 ST、Next 静态导出、屏幕阅读器/对比度、真实 Docker/VM 隔离执行（宿主 Docker 守护进程未运行、`wsl.exe` 被安全策略阻断）、真实外部模型与凭据均未验证；ATS-205 真只读场景在 Windows `chmod 0444` 不强制时记 `blocked`；`POST /api/adversarial-st/release` 恒 403，发布由人工评审决定；67 更新器 shell 脚本全量第 2 段受宿主 safe-delete 删除阈值阻断，以原生 Python 双向顺序/幂等验证补齐。
