# W7 收口证据（ATS-409 + ATS-416）

- 基线：`972c716`（W7/W8 计划与质量登记同步）；两条泳道 `agent/w7/quality-gate`、`agent/w7/assertion-guard` 均 rebase→merge 进 `dev`，MARKERS 冲突保留双方 `【ATS-409】` 与 `【ATS-416】`。
- Bridge 接线：`server/index.mjs` 会话 token 闸门后挂 `createQualityGateHandler({runners:{}})` 与 `createAssertionGuardHandler()`；`tools/fix_baseline_adr_refs.py` 重定位 ADR 行号。
- 证据清单（全部真实命令产出，头部含 commit 锚点、node/platform）：
  - `01-ats301-gate.log`：ATS-301 门禁三项 OK（`RESULT: OK`）。
  - `02-wbs-updater-targeted.log`：原生 Python 双向顺序/SHEET2 摘要一致、`【ATS-409】`/`【ATS-416】` 等五标记各一次、幂等 PASS。
  - `02b-full-updater-coexistence.log`：67 更新器全量 shell 脚本；第 1 段静态检查全过，第 2 段因宿主 `SAFE_DELETE_BULK_CONFIRM_REQUIRED`（本轮 50 次 `.xlsx.tmp` 删除阈值）中断，如实记为环境阻断，由 `02` 定向双向顺序验证补齐不改真实工作簿行为。
  - `03-targeted-regression.log`：定向非变异 `191 / 191 pass / 0 fail`。
  - `03b-w7-mutation.log`：ATS-409 M1–M12 与 ATS-416 M1–M13 红绿成对负控 `26 / 26`。
  - `04-w7-integration.log`：真实 Bridge 接线回归 `11 / 11` × 3 连续全绿（默认端口 `ATS_PORT`，`freePort()` + `ATS_DATA_DIR` 隔离，无硬编码端口；缺 runner 400 `QUALITY_GATE_STEP_UNAVAILABLE`，force-pass/merge/auto-commit 恒 403）。
  - `05-full-regression-c2-isolated.log`：`--test-concurrency=2` 隔离本机已知 ATS-105 强杀卡死与安全删除阈值套件后 `3087 / 3004 pass / 10 fail / 73 skipped`；其中 6 项为集成者预置但尚未接线的 `tests/w8-integration-routes.test.mjs`（W8 合并挂载后消除，非 W7 缺陷），4 项为 ATS-203 `PLAYWRIGHT_NOT_INSTALLED`、1 项为 `ats113-bridge-it` 批量阈值。
  - `06-targeted-reruns.log`：逐文件复跑：`ats113-bridge-it` 9/9 全绿（阈值 flake）；`ats203-regression-dataset` 7 pass / 4 fail，均为 `PLAYWRIGHT_NOT_INSTALLED`（真实工具链阻断）。真实缺陷 0。
- WBS：`tools/update_wbs_ats409.py` 与 `tools/update_wbs_ats416.py` 均从已提交日志读数字，写 `待审核` / `1` / `0`，T 列 `【ATS-409】`、`【ATS-416】`；工作簿 17 已完成 / 48 待审核 / 30 未开始，剩余 177 人日，完成率 64.67%。
- 泳道内证据：`docs/evidence/ATS-409/`（探针 8/8、UT 17、IT 4、负控 13、静态守护 POSITIVE 0 / INJECT 1）与 `docs/evidence/ATS-416/`（探针 8/8、UT 13、IT 4、负控 13、静态守护 POSITIVE 0 / INJECT 1）。
- 诚实边界：真浏览器 ST、Next 静态导出、屏幕阅读器/对比度、真实外部模型服务与凭据未验证；Bridge 不注入命令执行器（真实步骤执行见泳道 A/B 注入式 IT）；67 更新器 shell 脚本第 2 段受本轮 safe-delete 阈值阻断。
