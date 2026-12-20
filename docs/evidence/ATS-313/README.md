# ATS-313 证据索引

> 本目录只记录实际跑过的定向测试与副本自验。全部数字摘自下列日志，
> 未手工改写；`00-` 编号留给集成者校验和与日志。

## commit 锚点与环境

- 设计先行：`4c1c658d34422919b80f22cee42ce6dad617b1b3`（`design(ATS-313)`）
- 实现：`d8fec754c66ddab30c9ed1a61395636b86f53285`（`feat(ATS-313)`，含 WBS 更新器与 MARKERS）
- 日志头记录的锚点：实现提交 `d8fec754c66ddab30c9ed1a61395636b86f53285`
- node：`v22.23.4`；platform：`win32 x64`
- 分支：`agent/w4/workbench-ia`；worktree：`F:/ICHOR-wt/w4-workbench-ia`

## 日志索引（5 份，均带锚点头）

| 日志 | 命令 | 实测结果 |
|---|---|---|
| `01-node-test-ats313.log` | `node --test tests/ats313-ia.test.mjs tests/ats313-view.test.mjs` | `# tests 13 / # pass 13 / # fail 0`（UT-313-01..07 + VT-313-01a..f） |
| `02-ats111-regression.log` | `node --test tests/workbench-state.test.mjs` | `# tests 55 / # pass 55 / # fail 0`；ATS-111 四态/键盘模型未被破坏 |
| `03-wbs-updater-selfcheck.log` | `update_wbs_ats313.py --xlsx <COPY>` 两次 + 与 `update_wbs_ats218.py` 两种顺序共存 | `IDEMPOTENT: row ATS-313 unchanged`；a/b/idem 三份副本的 sheet1+sheet2 SHA-256 全为 `4b0415830880e963`；真实 `docs/WBS.xlsx` 未写 |
| `04-mutation.log` | `node tests/ats313-mutation.mjs` | `RESULT: 10/10`；GREEN exit=0，M1..M7/V1..V2 每个变异 exit=1 且失败项为**指定编号** |
| `05-wbs-helper.log` | `python tools/test_wbs_common.py` | `all checks passed`；`【ATS-313】` 已在 MARKERS 注册且脚本集合完全一致 |

## 负控红/绿成对

| id | 注入缺陷 | 期望失败断言 | 实测 |
|---|---|---|---|
| M1 | 两分区共用可见标题 | UT-313-01 | FAIL（红） |
| M2 | 导航过滤忽略查询 | UT-313-02 | FAIL（红） |
| M3 | `matched` 复制 `total` | UT-313-03 | FAIL（红） |
| M4 | `no-match` 冒用「暂无内容」 | UT-313-04 | FAIL（红） |
| M5 | 加载中仍返回搜索注解 | UT-313-05 | FAIL（红） |
| M6 | 隐藏区仍进焦点序列 | UT-313-06 | FAIL（红） |
| M7 | 入口失去兜底提示 | UT-313-07 | FAIL（红） |
| V1 | 搜索移回 catalog 条件 | VT-313-01c | FAIL（红） |
| V2 | 搜索注解冒用 `data-state` | VT-313-01d | FAIL（红） |

未变异树同时为 GREEN（13/13），因此上述红项不是「本来就是红的」。

## 未验证项与复现步骤（诚实边界）

1. **真实浏览器 ST / Next 静态导出未跑**：本 worktree 无 `node_modules` 与 `.next`，W4 纪律禁止泳道跑全量构建。复现：在集成者收口树安装 `apps/studio` 依赖并构建静态导出，启动 Bridge（默认端口由 `ATS_PORT` 决定）后按 `tools/ats111-probes/st-ats111.mjs` 的方式在真实 Chromium 下逐项验证：分区标题可见、`Ctrl+P` 从 `<body>` 到达搜索、类型查询后导航/列表/结果摘要三者一致、ATS-111 四态面板不被搜索注解覆盖。
2. **屏幕阅读器实机、对比度、窄屏手测未做**：本目录断言的是 ARIA 语义、DOM 标记与模型，不等于 NVDA/JAWS/VoiceOver 播报或视觉对比度实测。
3. **便携 UI 未同步**：`apps/studio/public/fallback.html` 不在本泳道文件面，ATS-313 的 IA 与搜索模型只覆盖 Next 工作台。
4. **ATS-301 门禁未由泳道跑**：按 W4 纪律由集成者统一执行；本泳道未新增端口字面量，新增文档均写「默认端口（ATS_PORT）」。

因此 WBS 状态写 `待审核`、完成率 `1`（100%），T 列逐字写明上述未验证项与复现步骤；不写「已完成」。
