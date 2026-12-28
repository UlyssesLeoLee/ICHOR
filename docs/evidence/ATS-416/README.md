# ATS-416 实测证据日志

全部日志由真实命令产出，头部记录 commit 锚点、`node --version` 与 `process.platform`：
- `01-probe.log`：`node tools/ats416-probes/probe-assertion-guard.mjs`（末行 `PROBE pass: 8 / 8`）
- `02-ut.log`：`node --test tests/ats416-assertion-guard.test.mjs 2>&1 | tee ...`（`# pass 13`）
- `03-it.log`：`node --test tests/ats416-assertion-guard-it.test.mjs 2>&1 | tee ...`（`# pass 4`）
- `04-mutation.log`：`node --test tests/ats416-mutation.test.mjs 2>&1 | tee ...`（`# pass 13`，M1–M13 红绿成对）
- `05-static-guard.log`：静态守护正控 `POSITIVE_EXIT 0` 与 `--inject` 负控 `INJECT_EXIT 1`

WBS 更新器 `tools/update_wbs_ats416.py` 只从上述已提交日志读取数字，缺日志即拒写；
本泳道仅以 `--xlsx <copy>` 副本自验，未修改真实 `docs/WBS.xlsx`。
