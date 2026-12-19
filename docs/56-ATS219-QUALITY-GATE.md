# 56 — ATS-219 v0.2.0 质量门：核心回归、RTM P0 覆盖与运维文档（设计先行）

- 任务：ATS-219「v0.2.0 质量门：Git-native + 可靠执行」（5 人日，P0，验证 ST）
- 分支：`agent/w3/exec-gate`（基线 dev `22d0e80`）；泳道 I（与 ATS-108 同泳道，本文档在 ATS-108 实现之后单独提交）
- 验收（WBS 原文）：**核心回归全绿；RTM 无 P0 未覆盖项；更新 `docs/12-DEPLOY-OPERATIONS.md`**。
- 状态纪律：环境阻断（缺 Playwright CLI / 浏览器）导致的未验证项**如实登记**，不得为好看把任务标已完成；本任务大概率置「待审核」100%，T 列写明阻断项与复验方法。

## 1. 现状调研（设计输入，只读实测）

### 1.1 回归入口

`npm test` = `node --test tests/*.test.mjs`（零依赖，Node v22.23.4）。当前 worktree 共 148 个 `tests/*.test.mjs`（含本泳道新增 5 个 ats108 套件）。W3 波次基线（docs/44）记录的既有失败面：4 项缺 Playwright CLI（环境阻断）+ 3 项 CRLF 锚点 + 1 项偶发；本任务以**本次全量实测**为准重新清点，不沿用旧数字。

### 1.2 RTM 与覆盖判定

- P0 需求清单来自 `docs/02-REQUIREMENTS.md`：FR-001~FR-020（20 项）+ NFR-001~005、NFR-008~011（9 项），共 **29 项 P0**（FR-021、NFR-006/007 为 P1，不入门禁）。以文档表格解析为准，不硬编码清单。
- `tests/rtm.json`：49 行 requirement→design/tests/status 映射（人工维护）。
- 覆盖矩阵：`server/traceability/builder.mjs` `buildGraph({root})` → `server/traceability/query.mjs` `indexGraph(graph)` → `server/traceability/coverage.mjs` `buildCoverageMatrix(view)`，三桶 covered / unverified / failed，`reconcileCoverage` 独立复算。builder 扫描 `docs/evidence/` transcripts 的 ✔/✖ 行作为执行凭据。
- WBS「需求追踪」工作表（sheet6）为第三份口径，用 python stdlib（zipfile+XML，只读）交叉核对，不重存工作簿。

### 1.3 运维文档

`docs/12-DEPLOY-OPERATIONS.md`（48 行）仍是 v0.1 口径：无 v0.2.0 的执行模型（ATS-208）、数据目录锁（ATS-207）、证据归档（ATS-209/215）、质量概览（ATS-216）、执行门（ATS-108）等运维事实。既有端口字面量为历史内容；**本次新增内容不引入新的端口字面量**，写「默认端口（ATS_PORT）」。

## 2. 交付设计

### 2.1 `server/execution/quality-gate.mjs`（纯函数，可 UT）

`evaluateQualityGate({ regression, rtm, operations }) → { verdict, gaps, summary }`

- 输入均为已采集的事实（不自己跑测试、不自己读盘）：
  - `regression`：`{ total, pass, fail, skipped, failures:[{name,kind}] }`，`kind` 区分 `environment`（缺 Playwright CLI 等环境阻断）与 `defect`。
  - `rtm`：`{ p0:[{key,bucket,reasons}] }`，bucket 来自 coverage 矩阵。
  - `operations`：`{ updated:boolean, sections:[...] }`，docs/12 是否含 v0.2.0 必备节。
- 判定规则（全部显式，不隐藏降级）：
  - `verdict='pass'` 当且仅当：fail=0（环境阻断也计入 fail，**不豁免**）且所有 P0 bucket=covered 且 operations.updated。
  - 否则 `verdict='review-required'`，`gaps` 逐条指名：每个失败测试（含 kind）、每个非 covered 的 P0（含 reasons）、缺失的运维节。
  - 环境阻断单列 `environmentBlocked` 计数供 T 列引用，但**不改变 verdict**——「待审核」正是该 verdict 的人读形式。
- 纯函数、无时钟、输出确定序（gaps 按 kind+key 排序），便于变异负控。

### 2.2 `tools/ats219-probes/rtm-p0-check.mjs`（ST 探针）

1. 解析 `docs/02-REQUIREMENTS.md` 表格提取 P0 集合（正则行解析，容错表头）。
2. `buildGraph({root}) → indexGraph → buildCoverageMatrix`，取 P0 行三桶分布；`reconciliation.ok` 必须为 true。
3. 与 `tests/rtm.json` 交叉：每个 P0 必须有 rtm 行且 tests 非空；缺口指名。
4. 调 python stdlib 只读解析 `docs/WBS.xlsx` sheet6，核对 P0 需求 key 集合一致（三方对账：docs/02 ↔ coverage ↔ sheet6）。
5. 输出逐需求 bucket 清单 + 汇总行（供证据日志与 WBS 更新器读取数字）。exit 语义：reconciliation 自身损坏 → `RESULT: BROKEN` exit 1；映射缺口（rtm.json/sheet6 缺 P0）→ `RESULT: GAPS` exit 1 并逐条指名；无缺口 → `RESULT: OK` exit 0。bucket 分布（covered/unverified/failed）是交质量门判定的**事实**，不是探针的成败。

### 2.3 测试与变异负控

- `tests/ats219-quality-gate.test.mjs`（UT）：pass 判定、环境阻断不豁免、P0 unverified/failed 逐条入 gaps、operations 缺节、空输入拒绝、gaps 确定序、rtm 行缺失。
- `tests/ats219-rtm.test.mjs`（IT）：真实仓库 root 上跑 rtm-p0-check 的解析与矩阵路径（只读），断言 P0 集合=29、reconciliation.ok、rtm.json 全覆盖 P0。
- 变异负控（worktree 内 `.ats219-scratch/` 临时副本，红/绿两份日志入证据）：
  - N1：把 evaluateQualityGate 的环境阻断改为豁免 → 「阻断不豁免」断言必须红；
  - N2：把 P0 判定改为「有 rtm 行即 covered」→ unverified P0 断言必须红；
  - N3：探针的 docs/02 解析副本漏掉 NFR 段 → P0=29 断言必须红。

### 2.4 全量回归与证据

- `npm test` 全量一次（负载敏感的 ATS-217 PERF 项若抖动，单独复跑并两份日志都保留）；逐失败项归类 environment/defect，defect 若属他泳道文件面只登记不修。
- 证据落 `docs/evidence/ATS-219/`：全量回归 transcript、失败分类清单、rtm-p0-check 输出、变异红绿对、docs/12 diff 摘要；README 写边界与复验方法。

### 2.5 `docs/12-DEPLOY-OPERATIONS.md` v0.2.0 更新

新增/修订（不加新端口字面量）：
- §2 启动与验证：数据目录单实例锁行为（ATS-207，已有部分内容补 v0.2.0 口径）；
- §3 数据位置：SQLite 镜像与损坏隔离（metadata.db.corrupt-*）、证据归档与到期清理（ATS-209/215）；
- §4 检查表：「不能停止运行」行更新为 ATS-108 执行门口径（/stop 幂等、taskkill 降级、重启 interrupted 恢复）；新增「重启后 run=interrupted」处置行；
- 新增「§7 v0.2.0 质量门」：npm test / ci_build_gate（含 execgate 步骤）/ RTM P0 覆盖核查（rtm-p0-check）/ 已知环境阻断项与复验方法（目标项目安装 Playwright CLI 与浏览器后复跑）。

## 3. 诚实边界（预先声明）

1. 真实浏览器执行链本机缺 Playwright CLI，相关 ST 项记「未验证（环境阻断）」；可引用 W2 ATS-107 证据作背景但不冒充本次实测。
2. coverage 矩阵的 covered 依赖 docs/evidence transcripts；P0 若为 unverified 是**事实**，门禁如实报 review-required，不通过改判定口径让它变绿。
3. `server/index.mjs` 等 H 泳道独占文件一律不碰；发现的缺陷只登记。
4. 全量回归中的偶发/负载抖动项单独复跑并保留两份日志，不静默重跑刷绿。
5. WBS 状态建议「待审核」100%，数字从已提交证据日志读取（缺则拒写）。

## 4. 实测结果（实现后补记，证据在 docs/evidence/ATS-219/）

- **全量回归**（`npm test`，2763 项）：2701 通过 / 7 失败 / 55 跳过。失败逐项分类（证据 02）：
  - environment ×4：ST-ATS-203-002/004/006/007（`PLAYWRIGHT_NOT_INSTALLED`，单独复跑仍红——本机缺 Playwright CLI，环境阻断）；
  - environment（负载抖动）×3：ST-ATS217-PERF-COLD/HOT（cold 3632ms、hot max 5881ms 超 3000ms 预算）与 IT-ATS202-API-009（fetch failed）——**单独复跑全绿**（证据 07），两份日志都保留，不静默刷绿；
  - defect ×0。55 项跳过均为环境阻断（sample 工程无 node_modules、无 adb 等），如实计数。
- **RTM P0 三方对账**（证据 03）：P0=29；coverage 三桶 covered=0 / unverified=26 / failed=3；rtm.json 缺 0；**WBS 需求追踪 sheet6 缺 NFR-001、NFR-005**（真实缺口，指名登记；sheet6 不在本泳道可改面，交集成者/评审处置）。
  - unverified 的主因是旧编号 ST 用例（ST-001~ST-041）在 docs/evidence 无 ✔ transcript（后续交付改用 ST-ATSxxx 命名）；UT/IT 级多数 case 已 covered，但 bucket 规则要求**全部** case 有执行凭据。
  - failed=3（FR-014/NFR-008/NFR-010）来自历史证据中的 ✖ 行（含变异负控的红日志），builder 按「最近一次执行失败」计——如实呈现，不改判定口径。
- **质量门判定**：`evaluateQualityGate` 输入上述事实 → **review-required**（环境阻断不豁免、P0 未全覆盖、sheet6 缺口指名）。人读状态＝**待审核**，不得标已完成。
- 门禁 UT 9/9、RTM IT 3/3、变异 N1-N3 红/原绿全对（证据 04-06）。