# 42 - ATS-217：500 用例索引性能与并发一致性 ST 设计

- 任务：`开发WBS!A38:T38`（ATS-217，S2，P0，4 人日，验证 ST）
- 前置：ATS-203（索引回归数据集）、ATS-214（500 用例夹具与批量选择），均已实质完成
- 完成定义：**500 用例索引 ≤3 秒（记录基线硬件）；并发 run 状态不重叠**
- 本文先于实现提交（设计先行）。实现只新增探针与测试，不改 `server/index.mjs`、`server/core.mjs` 等服务端源码；若实测暴露服务端性能缺陷，如实记录数字与修复建议，留给集成者。

## 1. 被测路径与计时口径

### 1.1 被测路径

真实 Bridge（`spawn node server/index.mjs`，端口用 `tests/helpers/free-port.mjs` 的 `freePort()` 获取，经 `ATS_PORT` 注入；数据目录用 `ATS_DATA_DIR` 隔离；不硬编码端口，产品默认端口（ATS_PORT）不变）上的索引/发现端点：

```
GET /api/projects/:id/tests
```

该端点有两条发现路径（`server/core.mjs` 的 `discoverTestsAsync`）：

| 路径 | 触发条件 | 耗时构成 |
|---|---|---|
| 静态索引（`discovery:'static'`） | 项目未标记可信（默认） | Bridge 进程内：读 50 个源文件、词法扫描、UID 解析、HTTP 应答 |
| 权威索引（`discovery:'authoritative'`） | 项目标记可信 | Bridge 派生项目自己的 `playwright test --list` 子进程（node 启动 + 配置/用例文件转译），再做一致性比对与 UID 解析 |

### 1.2 预算归属（先于测量固定）

**≤3000ms 预算断言（`PERF-INDEX-BUDGET`）作用于 Bridge 自身的索引路径，即默认的静态发现应答**：冷、热两组的 max 都必须 ≤3000ms。理由：

1. 这是工作台目录页服务 500 用例列表的默认路径（ATS-214 的 500 用例验收即在此路径上），也是「索引」一词在 ATS-203/ATS-214 语境下的所指；
2. 权威发现的主体耗时是**外部引擎子进程**（项目自己的 CLI 启动与转译），不是 Bridge 索引代码的耗时。把它计入 Bridge 索引预算，测的是另一台「机器」（引擎进程），口径不纯。

**权威索引路径同样实测并完整记录**（冷 + 热×3），作为 INFORMATIONAL 数字进入 JSON、证据日志与 README：若超过 3 秒，如实记录为发现项并给出修复建议（如列表缓存、CLI 预热），不在本任务内改服务端。两组数字都不允许修饰。

### 1.3 冷/热定义

- **冷（cold）**：新spawn 的 Bridge 进程、新注册项目后的**第一次** `GET /tests`。进程冷启动、夹具刚写完、Bridge 内无任何该项目的缓存状态。
- **热（hot）**：同一 Bridge、同一项目、同一信任态下**连续重复**请求。静态组取 10 次，权威组取 3 次（每次都要派生 CLI 子进程，成本高）。
- 计时用客户端 `performance.now()` 包住整个 HTTP 请求（含 500 条用例 JSON 的传输），即读者真实等待的墙钟时间。
- 统计量：p50/p95/max，百分位用最近秩法（`ceil(p*n)` 位，升序）。冷组只有 1 个样本，p50/p95/max 同值，如实记录。

### 1.4 断言

`PERF-INDEX-BUDGET: PASS` 当且仅当：静态冷 max ≤3000ms 且静态热 max ≤3000ms，且两组应答都恰好返回 500 条用例。任一不满足即 FAIL，实测数字原样输出。

### 1.5 负载口径（集成收口时补充）

预算是**静息机器**上的墙钟断言。全量 `npm test` 并行跑时机器饱和，墙钟数字混入了无关负载（实测热 max 曾达 3536ms，而单独跑为 407ms）。因此：

- **权威测量**是独立运行的 ST 台架 `tools/ats217-probes/st-ats217.mjs`（证据采集时单独执行，记录硬件基线），预算断言不打折。
- `tests/ats217-index-perf.test.mjs` 在断言预算前先跑**负载探针**（`measureLoad(api)`：主判据是**同一 Bridge 的 `/api/health` 轻量往返**×3 取中位——它与索引请求共用 HTTP/事件循环路径但不做文件工作，>500ms 即判饱和；辅判据为 25ms 定时器×3 中位漂移 >100ms。只用定时器漂移会漏判 CPU 竞争：实测饱和时漂移小而索引请求 2~4 秒）。热组在循环前后各探一次，任一饱和即判饱和。饱和时：功能断言（200/500 条/静态路径）照常执行，实测数字照常输出，预算断言以 `skip` 记录原因并交由 ST 台架裁决；静息时预算断言原样执行。判别逻辑的要点：**health 快而索引慢 = 索引真缺陷（必须红）；health 也慢 = 环境负载（skip 交台架）**。
- 这不是放宽验收：skip 带明确原因与实测值，权威 PASS/FAIL 仍由台架给出；负控（延迟注入）在静息条件下仍必须变红。

**W3 补充（CPU 竞争判据）**：W3 并行收口时实测到 health 判据的盲区——并发 CPU 重型构建（cargo/npm）把 300ms 级同步索引拉到 4720ms（单独跑 461ms），而亚毫秒的 `/api/health` 仍远低于 500ms 阈值，定时器漂移也不超 100ms，于是预算断言误红。`measureLoad` 增加第三判据：**固定同步 CPU 工作量**（20k 轮 sha256(1KiB)，静息基线硬件 i7-13700F 实测 41–48ms），>200ms（约 4 倍）即判 CPU 被抢占，与 health/漂移判据取或。判别力不变：注入的**异步**延迟不消耗 CPU，工作量探针保持快，负控仍必须红；真实的同步索引回归同样不触发 skip。返回值增加 `cpuMs` 字段，skip 日志一并输出。

## 2. 500 用例夹具来源

复用 ATS-214 的生成方式（`tools/ats214-probes/st-ats214.mjs` 的 `files500`）：

- 50 个文件 `tests/m00.spec.ts … m49.spec.ts`，每文件 10 条 `test()`，共 500 条；
- 标题 `case NNN moduleF 登录流程`，标签按 `['@smoke','@slow','@api','@ui','@regression']` 轮转，`n%3===0` 追加第二标签；
- **用例体互不相同**（`await Promise.resolve('nNNN')`）：空体会让所有用例共享同一指纹，UID 退化为不稳定的 provisional 序号（ATS-214 已论证），性能与并发测量都必须用真实可识别的用例；并发夹具另在每条用例体追加 400ms sleep（用例体仍互不相同），让 run 有真实时长（含引擎启动约 6 秒），使「同时在跑」可被观察；索引测量夹具不加 sleep；
- `package.json`、`playwright.config.ts`（testDir './tests'，workers 1）、`.gitignore`（忽略 node_modules junction）、`git init + commit`（Bridge 读 commit）；
- `node_modules` 以 JUNCTION 指向真实 `@playwright/test` 安装（候选：`ATS217_PLAYWRIGHT_MODULES` 环境变量、`examples/sample-playwright/node_modules`、`D:/ICHOR/examples/sample-playwright/node_modules`、本 worktree 的 `.ats217-scratch/deps/node_modules`）。找不到真实 CLI 时：静态性能测试仍可跑（不需要 CLI）；权威测量与并发测试**跳过并写明原因**，绝不冒充通过。

## 3. 并发 run 状态重叠判据

Bridge 拒绝同一项目的第二个并发 run（`PROJECT_ALREADY_RUNNING`，409），因此并发场景是**同一 Bridge 下多个独立项目同时各跑一个 run**：4 份独立的 500 用例夹具副本（独立根目录、独立 git 仓库），注册为 4 个项目。提交顺序：先提交项目 0 的 run，**立即**探测同项目重复提交闸（此刻该 run 必然在跑——引擎启动需数秒，避免「run 已跑完才探测」的时序假阴性），再并发提交其余 3 个 run，形成 4 run 同时在飞。每个 run 各选 m00 文件的 10 条用例。轮询时同步读取全部 run 状态，**实测**到的最大同时 `running` 数必须 ≥2（并发必须被观察到，不允许假设）。

判据（全部满足才 `CONCURRENCY-NO-OVERLAP: PASS`）：

| 编号 | 维度 | 判据 |
|---|---|---|
| C1 | UID | 4 个 run 的 id/uid 两两不同；每个 run 的 `selectionUids` ⊆ 自己项目的目录 UID 集；任意两个 run 的选中 UID 集不相交；每个 run 的 attempts 的 `testUid` ⊆ 自己的选中集 |
| C2 | 序号 | 每个项目首个 run 的执行序号 `seq=1`（项目间序号各自独立，不共用计数器）；每个 run 的事件序号恰为 1..N：`/replay` 的 `gaps=[]`、`duplicates=[]`、`unsequenced=[]`；(runId, seq) 全局唯一；state 中 `run.events` 的序号列与持久日志回放一致 |
| C3 | status | 每个 run 终态为 `passed`；`/replay` `agrees=true` 且 `valid=true`（事件流复演出的状态就是该 run 自己的状态，不被别的 run 污染）；run 运行期间对**同一项目**再次提交 run 被 409 `PROJECT_ALREADY_RUNNING` 拒绝（防重叠闸本身有效）；轮询实测的最大同时 `running` 数 ≥2（并发被观察到，非假设） |

## 4. 基线硬件记录字段

用 node `os` 模块采集，写入证据日志头、ST JSON 与 README：

- `platform`（`os.platform()`）、`arch`（`os.arch()`）、`osRelease`（`os.release()`）
- `cpuModel`（`os.cpus()[0].model`）、`cores`（`os.cpus().length`）
- `totalMemGB`（`os.totalmem()`，GiB，1 位小数）
- `node`（`process.version`）
- 证据日志头另带 commit 锚点（`git rev-parse HEAD`）与 UTC 时间戳。

## 5. 变异负控（两种，都必须先红后绿）

变异施加在 **scratch 目录里的 server 副本**上（`tools/ats217-probes/mutate-server.mjs` 复制 `server/` 并 junction `apps/`），真实服务端文件一个字节都不动；ST 探针用 `--server-root` 指向副本启动 Bridge：

| 变异 | 注入点 | 必须变红的断言 |
|---|---|---|
| `index-delay` | 副本 `index.mjs` 的 `GET /tests` 路由入口注入 `await new Promise(r=>setTimeout(r,4000))` | `PERF-INDEX-BUDGET`（冷/热都 >3000ms） |
| `shared-event-seq` | 副本 `execution/model.mjs` 的 `nextEventSeq` 改为模块级共享计数器（所有 run 共用一个自增变量） | `CONCURRENCY-NO-OVERLAP`（并发 run 的事件序号互相穿插，各 run 流出现 gaps） |

注入脚本必须校验锚点唯一命中，否则报错退出（防止变异落空造成假绿）。负控运行后，用未变异的真实 server 复跑 ST，两条断言必须恢复 PASS。红、绿两种结果都进证据日志。

## 6. 交付物与证据

- `tools/ats217-probes/st-ats217.mjs`：ST 台架，输出人类可读断言行 + 机读 JSON（`--json` 落盘，日志内嵌 `ST-JSON-BEGIN/END` 块）；`--only perf|concurrency` 支持负控单测；退出码 = 失败断言数。
- `tests/ats217-index-perf.test.mjs`：静态索引冷/热 ≤3s 的 node:test（不需要真实 CLI）。
- `tests/ats217-concurrency.test.mjs`：§3 判据的 node:test（需要真实 CLI，缺则跳过并写明原因）。
- `tools/ats217-probes/collect-evidence.sh`：日志头带 commit 与硬件基线（参照 ats210 写法，无校验和步骤）；依次收集测试、ST、两种负控（期望红）、恢复（期望绿）、ATS-301 门禁、更新器共存。
- `tools/update_wbs_ats217.py`：仿 `update_wbs_ats210.py` 的 surgical patch；**必须从已提交证据日志读到 `PERF-INDEX-BUDGET: PASS` 与 `CONCURRENCY-NO-OVERLAP: PASS` 及实测数字才写入**，缺日志/缺数字/任一 FAIL 一律拒绝；幂等；总览用 `wbs_common.totals()` 派生；只在 worktree 内副本（`.wbs-copy.xlsx`）上验证。`wbs_common.MARKERS` 末尾追加 `【ATS-217】`（唯一允许的共享文件改动）。

## 7. 非目标

- 不改服务端源码、不改共享工作簿/校验和/基线文档；不运行全量 `npm test`。
- 不把权威索引的引擎子进程耗时冒充为 Bridge 索引耗时，也不因它超 3 秒而隐瞒数字。
- 不在新 Markdown 中写出默认端口数字字面量；一律表述为「默认端口（ATS_PORT）」。