# 既有失败分诊（BASELINE FAILURES，W2.5.3）

- 分诊基线：commit `49c96a0fd43355f4bceacebac280e6cf7a5a54cd`（分支 `agent/w2/governance`，与 dev 相同）；node v22.23.4；Windows；cwd `F:/ICHOR-wt/governance`。
- 分诊日期：2026-12-18。所有日志在 `docs/evidence/baseline-failures/*.log`，日志头带 commit 锚点。
- **边界**：本工作包只分诊、不修复；未改任何源码/测试/配置。按任务约束未跑全量 `npm test`，以单文件复现为准；全量并发场景的失败未在本轮直接复现的，逐项注明。
- 基线出处：`docs/39-DEV-WBS-2026-12-W2.md` §0（2079 项中 8 失败，于 `fc517cc` 复现）；`docs/evidence/ATS-112/README.md`（4 项 ATS-203 ST 缺 Playwright CLI / 3 项 ATS-308 变异锚点 / 1 项 AI 适配器并发超时）。
- **W3 更新（2026-12-19）**：#5~#7（ATS-308 M4/M5/M6）已修复并验证，见 §4；基线失败预期 **8→5**。#1~#4（环境）与 #8（偶发）未修复，原分诊结论维持。

## 1. 分诊结论总表

| # | 失败项 | 所在文件 | 本轮单跑结果 | 分类 | 证据日志 |
|---|---|---|---|---|---|
| 1 | ST-ATS-203-002（字面标题参数化循环） | `tests/ats203-regression-dataset.test.mjs` | **失败**（PLAYWRIGHT_NOT_INSTALLED） | 环境缺失 | `ats203-regression-dataset.log` |
| 2 | ST-ATS-203-004（同 describe 同标题歧义） | 同上 | **失败**（同上） | 环境缺失 | 同上 |
| 3 | ST-ATS-203-006（对称项目矩阵） | 同上 | **失败**（同上） | 环境缺失 | 同上 |
| 4 | ST-ATS-203-007（非对称项目矩阵） | 同上 | **失败**（同上） | 环境缺失 | 同上 |
| 5 | M4（运行期产物被误报 broken） | `tests/ats308-import-mutation.test.mjs` | 修复前**失败**（mutation anchor is not in the source）→ **W3 已修复并验证通过**（见 §4） | 锚点陈旧（原分类）→ **实测更正：CRLF 检出下多行锚点失配**，非源码演进、非产品缺陷 | `ats308-import-mutation.log`、`ats308-anchor-lineending-analysis.log`；修复验证：`ATS-308/08~12-*.log` |
| 6 | M5（外部路径被误报 broken） | 同上 | 同上（**W3 已修复**，见 §4） | 同上 | 同上 |
| 7 | M6（导入改写正文） | 同上 | 同上（**W3 已修复**，见 §4） | 同上 | 同上 |
| 8 | R2-P6（挂起 provider 不吃满 deadline） | `tests/ai-adapter.test.mjs:1138` | **通过**（整文件 82 项全绿；R2-P6 单跑 ×10 全绿） | 偶发超时（并发负载相关；本轮未复现全量并发失败） | `ai-adapter.log`、`ai-adapter-r2p6-repeat.log` |

**「ATS-203 ST 相关失败」的归类核实**：即上表 #1~#4 本身（`docs/evidence/ATS-112/README.md` 明确这 4 项就是 ATS-203 的 ST 用例），**不是第 9 项额外失败**。本轮实测该文件 11 项：7 过 4 败，失败项与基线记录一致。

## 2. 逐项分诊

### #1~#4：ATS-203 ST 四项 —— 环境缺失（缺 Playwright CLI）

- **复现**：`node --test tests/ats203-regression-dataset.test.mjs` → 11 项中 4 败：ST-ATS-203-002/004/006/007，断言差异均为期望权威索引结果、实得 `PLAYWRIGHT_NOT_INSTALLED`。
- **根因**（实测环境）：该测试的权威索引用**被测项目自己的** Playwright CLI（`playwright test --list`）。CLI 查找链（`tests/ats203-regression-dataset.test.mjs:78-88`）三个候选全部不可达：
  1. 环境变量 `ATS203_PLAYWRIGHT_MODULES`：未设置；
  2. `<repo>/examples/sample-playwright/node_modules`：本 worktree 中不存在（node_modules 不入库）；
  3. 回退路径 `D:/ICHOR/examples/sample-playwright/node_modules`：本机不存在。
- **定性**：环境缺失，不是产品缺陷——产品行为恰是设计承诺「无 CLI 时如实报 PLAYWRIGHT_NOT_INSTALLED，不假装」；是这 4 条 ST 断言需要真 CLI 而环境没给。
- **修复建议（不实施）**：在 `examples/sample-playwright` 执行依赖安装（使其 `@playwright/test/cli.js` 可达），或设置 `ATS203_PLAYWRIGHT_MODULES` 指向既有依赖树后复跑。属环境准备/后续任务，不在 W2 治理边界内。

### #5~#7：ATS-308 变异负控 M4/M5/M6 —— 原分类「锚点陈旧」，实测更正为**检出行尾导致的锚点失配**

- **复现**：`node --test tests/ats308-import-mutation.test.mjs` → 7 项中 3 败（M4/M5/M6），错误均为 `the mutation anchor is not in the source: …`；单行锚点的 M1/M2/M3/M7 通过。
- **实测根因**（详见 `ats308-anchor-lineending-analysis.log`）：
  1. 本检出 `git config core.autocrlf=true`，`server/import/design-index.mjs` 工作树文件为 **CRLF**（692 处 CRLF、0 处裸 LF）；
  2. 测试中 M4/M5/M6 的锚点是**多行模板字面量**；ECMAScript 规范把模板字面量中的 CRLF 归一化为 LF（node 实测验证），故运行时锚点为 LF 行尾；
  3. `text.includes(from)`（`tests/ats308-import-mutation.test.mjs:52`）以 LF 锚点匹配 CRLF 源码 → 永远失配。Python 字节级检查证实：三个锚点的 LF 形态在源码中不存在、CRLF 形态存在。
- **对基线说法的更正**：`git log --all` 显示 `server/import/design-index.mjs` 与该测试文件自 `93095fd`（ATS-308 交付）以来**均无任何改动**——「源码锚点在 ATS-314 合入后已过期」的说法与 git 历史不符。失配与源码演进无关，是**检出配置（CRLF）× 多行锚点写法**的环境性/测试脆弱性问题。
- **产品无缺陷佐证**：`node --test tests/ats308-import.test.mjs tests/ats308-import-it.test.mjs` → **40 项全绿**（`ats308-import-positive.log`），导入器正向行为完好。
- **修复建议（不实施）**：变异测试在匹配前对源码与锚点做行尾归一化（如统一 `\r\n → \n`），或改用单行锚点/正则；亦可评审统一检出策略（`.gitattributes`/autocrlf）。留给后续任务，须评审立项。
- **对复核的影响**：ATS-308 的「待审核」复核（见 `REVIEW-BACKLOG.md`）必须显式处置本项：负控当前不可运行不等于负控通过。

### #8：R2-P6 —— 偶发超时（并发负载相关）

- **复现尝试**：`node --test tests/ai-adapter.test.mjs` → **82 项全部通过，0 失败**；`--test-name-pattern=R2-P6` 单独连跑 **10 次全部通过**。
- **机理**：该用例给 fallback 链的总 deadline 仅 **300ms**（`tests/ai-adapter.test.mjs:1158`），第一个 provider 挂起、靠 abort 切换到第二个。单跑时时序宽裕；全量套件并发跑多个测试文件时 CPU/事件循环拥塞，abort→重试→响应的链路可能吃满 300ms 而超时——与基线记录「并发负载下偶发」一致。
- **定性**：偶发超时（单跑通过、全量偶败）。**本轮未跑全量，未直接复现并发失败**，此定性依据 = 单跑全绿实测 + 基线记录（`ATS-112/README.md`）；并发场景的最终确认标注**待核实**（留给下次全量回归观察）。
- **修复建议（不实施）**：放宽该用例 deadline（如 300ms→2s）或注入可控时钟消除对真实时序的依赖；属测试健壮性改进，须评审立项。

### 排除项：mobile-import-it

`node --test tests/mobile-import-it.test.mjs` → **17 项全绿**（`mobile-import-it.log`），与 8 项基线失败无关，排除嫌疑。

## 3. 汇总

- 8 项基线失败全部定位：**环境缺失 4**（#1~#4）、**锚点失配 3**（#5~#7，原登记「锚点陈旧」，实测更正为 CRLF 检出问题，源码未演进）、**偶发超时 1**（#8，单跑通过）。**真实产品缺陷 0 项**。
- 本轮单文件复现：7 项失败稳定复现，1 项（R2-P6）单跑通过——与「偶发/并发相关」登记一致。
- 本工作包未实施任何修复；W2 出口口径仍是「不新增失败」，这 8 项不得被冒充为已修复。
- 需评审决策：#5~#7 的修复归属（建议随 ATS-308 复核整改一并立项）；#8 的测试健壮性改进是否立项；#1~#4 的环境准备责任人。
## 4. W3 波次1 泳道G 更新（2026-12-19）：#5~#7 已修复，基线失败预期 8→5

- 修复提交：`5d5a1ec`（分支 `agent/w3/governance`，基于 dev `e92e024`）；node v22.23.4 / win32 x64；cwd `F:/ICHOR-wt/w3-governance`。
- **修复内容**（只动 `tests/ats308-import-mutation.test.mjs`，源码零改动）：`mutated()` 匹配前对源码与 from/to 锚点做 `\r\n → \n` 归一化（三个多行锚点的语义特征在当前源码中逐字存在，经 LF 归一化后全部命中，无需重写锚点）；另加 no-op 变异拒绝校验。**断言未弱化**：锚点缺失仍抛错，7 个变异的双向断言（变异必须红 + 实装必须绿）原样保留。
- **验证证据**（均在 `docs/evidence/ATS-308/`，日志头带 commit 锚点）：
  - `08-mutation-prefix-baseline.log`：修复前原版测试（取自 `e92e024`）→ **7 项中 4 过 3 败**（M4/M5/M6，锚点失配），复现分诊结论。
  - `09-mutation-postfix.log`：修复后 → **7 项全绿**。
  - `10-manual-negative-control.log`（探针 `probe-manual-negative-control.mjs`）：M4/M5/M6 逐个手工注入——注入后被守护性质被违反（RED，负控有效）、恢复后性质成立（GREEN）；no-op 变异与不存在锚点均被拒绝。**ALL PASS**。
  - `11-mutation-lf-compat.log`：LF 检出模拟（临时树 LF 化源码副本，仓库源码未动）→ **7 项全绿**，CRLF/LF 双兼容。
  - `12-import-positive-postfix.log`：导入正向 ut+it → **40 项全绿**，产品行为不受影响。
- **基线口径更新**：8 项基线失败中 #5~#7 已修复，剩余 **5 项** = #1~#4（环境缺 Playwright CLI，**未修复**，须环境准备后复跑）+ #8（R2-P6 偶发并发超时，**未修复**，单跑通过、并发定性仍待下次全量回归观察）。本轮按纪律未跑全量 `npm test`，「8→5」为单文件验证推得的预期值，最终以环境补齐后的全量回归为准。
- 对复核的影响：ATS-308 复核时对本项的处置结论可引本节与上述日志；「负控当前不可运行」的保留意见自 `5d5a1ec` 起解除。

## 5. 全量并发回归复核（2026-12-30，HEAD 锚点 `66d6eff5`）

> 本节记录**实测复核结论**，不改写 §1~§4 的历史分诊事实；供 `docs/evidence/REVIEW-BACKLOG.md` §0 第 5 条逐项复核引用。

- 基线：16 分片全量自测（`tools/self-test/run.mjs --shard=K/16` + `tools/self-test/merge-shards.mjs`），
  `docs/evidence/SELF-TEST/triage.json` / `self-test.junit.xml` 实测 **3262 cases · pass=3251 · fail=0 · skipped=11**，
  16 个分片 HEAD 全部为 `66d6eff5`；剩余 11 项跳过全部为 Android `adb` 未安装（诚实跳过，不计 PASS）。
- **#1~#4（ATS-203 ST 四项，环境缺失）已解除**：`examples/sample-playwright` 安装并固定 `@playwright/test@1.65.0`
  （匹配本机已装 Chromium），且 `server/discovery/playwright-list.mjs` 修复 1.65 共享 `spec.id` 项目矩阵解析；
  单文件复跑 `tests/ats203-regression-dataset.test.mjs` → **11/11 PASS / 0 fail**，全量分片亦为 0 fail。
- **#5~#7（ATS-308 M4/M5/M6）保持 §4 已修复结论**：单文件复跑 `tests/ats308-import-mutation.test.mjs`
  → **7/7 PASS / 0 fail**，全量分片亦为 0 fail。
- **#8（R2-P6 并发偶发超时）本轮全量并发未复现**：单文件复跑 `tests/ai-adapter.test.mjs` → **82/82 PASS / 0 fail**，
  16 分片并发全量 0 fail。按实测口径记为「本基线全量回归未见复发」，不承诺未来所有负载下永不超时。
- 结论：8 项历史基线失败在本机真实夹具与全量并发回归下均为 **0 失败**；该结论仅覆盖本机已实测环境，
  不外推至 ST-013 物理断网、ST-014 同 LAN 他机、ST-020 macOS/Linux、Docker/WSL 或真实外部服务。
