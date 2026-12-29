# AI Test Studio — 文档总目录与版本基线

- 文档集合：ATS-2026-001
- 产品名称：AI Test Studio；实现版本 v0.1.0；长期目标 v1.0
- 基准日期：2026-11-03；文档语言：中文，IPA 工程术语保留日文
- 状态区分：`IMPLEMENTED` 为当前代码已实现；`DESIGNED` 为已设计未实现；`P1/P2` 为远期计划。所有测试记录必须与状态一致。

| 文件 | 文书类别 | 覆盖范围 |
|---|---|---|
| 01-RESEARCH-DECISIONS.md | 技术调査・设计决策 | 跨领域研究模式、取舍、ADR |
| 02-REQUIREMENTS.md | 要件定義書 | 业务要件、功能/非功能、验收 |
| 03-BASIC-DESIGN.md | 基本設計書 | UI、外部接口、组件与运行逻辑 |
| 04-DETAILED-DESIGN.md | 詳細設計書 | 接口、状态机、算法、异常处理 |
| 05-UI-UX.md | 画面設計書 | 信息架构、交互、操作反馈 |
| 06-DATA-DESIGN.md | 数据設計書 | 实体、文件、ER 与一致性 |
| 07-UT-TEST-DESIGN.md | 単体テスト設計書 | 断言、边界、异常与运行条件 |
| 08-IT-TEST-DESIGN.md | 結合テスト設計書 | Node API、文件、Runner 协作 |
| 09-ST-TEST-DESIGN.md | システムテスト設計書 | E2E/UAT、性能、安全、恢复 |
| 10-RTM.md | 追跡マトリクス | 要件-设计-测试-实现状态 |
| 11-SECURITY-RISK.md | セキュリティ・リスク | 威胁、鉴权、信任边界、隐私 |
| 12-DEPLOY-OPERATIONS.md | 運用設計書 | 启动、监控、备份、故障处理 |
| 13-ROADMAP.md | 開発計画書 | MVP/P1/P2、优先级、质量门禁 |
| 14-REVIEW-VERIFICATION.md | 設計・実装レビュー | 自审、已执行测试与未验证项 |
| 15-REFERENCES-LICENSES.md | 调査参考・ライセンス | 官方参考及许可证边界 |
| 16-BASELINE-ADR.md | 基线冻结・ADR | v0.1 已实现/待实测/未实现、3 项阻断、接口与构建约束清单 |
| 17-BUILD-CI.md | 構建・CI 基線 | ATS-102：锁文件、依赖清单、Windows CI 构建脚本与实测证据 |
| 22-FRONTEND-EXPORT.md | 前端交付・検証 | ATS-103：Next.js 16 静态导出构建、Bridge 静态提供与 API 契约实测、实测证据与未验证项 |
| 17-AGENT-CONTRACT.md | Agent 契約 | Agent 契约 v1：作用域、预算、输入出处、角色能力、提案与评审状态机、权限边界与实测证据 |
| 18-UID-SPEC.md | 稳定 UID 规范 | Project/TestDefinition/Run/Attempt 的标识符规则、迁移脚本与已知边界 |
| 32-CASE-SEARCH-SELECTION.md | 用例检索・标签・过滤・批量运行选择设计书 | ATS-214：按用例名/文件/标签检索；多标签的「任一/全部」口径与可见标注；搜索与过滤按**交集**（集合语义）叠加；标签进入目录（静态索引读源码、权威索引读 CLI，实测逐条一致）；选择集合的自含快照、未知 UID 拒绝、按文件分组的批次链；「选了什么/跑了什么」对账；实测证据与已知边界 |
| 28-QUALITY-OVERVIEW.md | 质量概览设计书 | ATS-216：失败聚类/Flaky 基础指标（非 AI）；失败/重试/取消的分组、指标与原始结果的对账、确定性聚类与跨运行不稳定用例、两个界面共用一份实现、变异测试的可证伪性证据与已知边界 |
| 24-EXECUTION-MODEL.md | 执行模型设计书 | ATS-208：Run/Test/Attempt 与事件序号统一模型；重试不覆盖初次尝试、事件可按 run+sequence 复演；修复前的实测缺陷与修复后的对照、状态机与复演的接口面、实测证据与已知边界 |
| 23-AUTHORITATIVE-DISCOVERY.md | 权威发现设计书 | ATS-202：`playwright test --list` 权威索引、信任闸门（未可信仓库不可调用 `--list`）、身份阶梯、CLI 一致性的度量、实测证据与已知边界 |
| 24-STATE-MIGRATION.md | 状态迁移设计书 | ATS-206：v0.1 状态的安全导入迁移 CLI、计数一致性口径、备份与自动回滚、迁移内核的两条规则与已知边界 |
| 26-IDENTITY-MAPPER.md | 身份映射器设计书 | ATS-204：文件/标题变化时的 UID 重识别与歧义提示；运行侧按信号强度绑定的阶梯、整次运行才算得清的四件事、动态用例的锚点（位置 + 次序；次序 = CLI 的报告次序）、锚点不得覆盖已有身份的四条规则、显式 token 的重复判定在权威目录与静态目录上都传到运行侧、项目矩阵是一个用例（caseKey 带 describe 路径）、实测证据与已知边界 |
| 29-EVIDENCE-WORKBENCH.md | 证据工作台设计书 | ATS-215：Trace/附件定位与执行前后对照；从失败用例到 Trace 的两级定位（引擎记录为准、命名规则兜底）与定位失败的报告、归档时的摘要与文件时间（不重算摘要）、2 次点击预算的数法、执行前后对照的配对与"不同 commit 不可比"、两个界面共用一份实现、真实浏览器里的实测证据与已知边界 |
| 27-EVIDENCE-MANIFEST.md | 证据清单设计书 | ATS-209：Evidence Manifest、SHA-256、内容寻址去重与保留期清理；清单带所属运行与整组摘要、篡改可检出并指名文件、到期只删证据不删 Run 元数据、清理离线执行与审计日志、已知边界 |
| 18-RUNNER-ADAPTER-CONTRACT.md | Runner/Reporter 适配器契约 | ATS-301：适配器契约 v1、能力协商与拒绝规则 |
| 33-TRACEABILITY-GRAPH.md | 语义图谱 Schema 设计书 | ATS-307：Requirement→Design→TestCase→Script→Run→Evidence 追溯链；节点/边的稳定 UID・出所・Git commit、循环与孤児辺の検査、欠けた環の可視化（gap 語彙）、両方向 walk（join は run 経由）、カタログと実装の drift 検出；详见 docs/evidence/ATS-307/ |
| 19-REMOTE-RUNNER-PROTOCOL.md | 远程协议・威胁模型 | S5 远程执行面的信任边界、认证、版本握手、租户隔离、拒绝规则（ADR-015~023，全部 DESIGNED） |
| 20-PARALLEL-ORCHESTRATION.md | 并行编排 | 多任务并行执行的编排约束 |
| 29-REMOTE-SCHEDULING.md | 远程调度内核 | ATS-502：Job 队列/租约/心跳/幂等键/重试的实现与实测证据（ADR-024~034）；含租约 fencing、`running` 态回收与服务端租约上限；节点协议与执行仍未实现 |
| 21-CONTROL-PLANE-API.md | 控制面 API・边界分离 | ATS-506：部署式控制面 API（`/cp/v1`）与桌面本地 API 的进程/端点/凭据/错误码分离、入站与出站边界规则、启动配置、桌面侧调用边界与实测证据 |
| 21-PLUGIN-CONTRACT.md | 插件契約 | ATS-512 插件契约 v1：插件 Manifest、封闭权限清单、宿主策略档位、Runner SDK 操作面、审计与证据边界、**宿主持有的权威提案记录**、文件与项目两层作用域、协议样例（ADR-024~028；契约层已实现，插件宿主与沙箱未实现） |
| 23-AI-DATA-SECURITY.md | AI 数据安全 | ATS-402：AI API Key 存储与数据外传知情授权（系统凭据库 + 引用式落盘、preview→confirm→grant 三步授权、平台侧复算内容摘要、放行与拒绝都进外传审计、错误码与实测证据；模型提供商接入见 ATS-403） |
| 30-MODEL-ADAPTER.md | 模型 API 适配层 | ATS-403：可替换模型 API 适配器与错误回退（两种兼容协议、协议/传输/提供商/回退/编排五层分离、稳定的 AI_* 错误码与表驱动状态映射、可配置的回退顺序、密钥只在发请求时从凭据库取、外传闸门前置、失败不污染工作区；**未用真实模型与真实密钥端到端验证**） |
| 34-TRIAGE-DIAGNOSIS.md | 失败归因设计书 | ATS-410：失败归类（脚本/产品/环境/不确定，封闭集合）、每条推断附**可核对来源**（证据引用带可复算摘要、越界与不存在一律拒绝）、可疑变更（两次 commit 不同 + 同一用例 + 只看测试脚本）、差异建议**不含**修复动作、归因**只读**（不写文件/不改断言/不提交，Git 历史由注入的读取器提供）、**未用真实模型端到端验证** |
| 35-DESIGN-IMPORT.md | 设计资料索引器设计书 | ATS-308：设计文档（`docs/` Markdown 56 份）与 `.aitest` 追踪资产的导入索引；引用按 5 个 verdict 分类（resolved / ambiguous / runtime / external / broken）、失效与重名链接**出报告但不修复**、**导入只读不改正文**（API 只有 GET）、坏链报告的词汇**不区分**真缺的文件与另一种不在（报告**偏强**，如实记录）、§ 编号照合与被测项目自有设计基线索引**未实现**（见 `docs/evidence/ATS-308/`） |
| 36-AST-CONTROLLED-SUBSET.md | AST 受控步骤子集设计书 | ATS-314：受控步骤子集识别与**不可反写提示**——白名单**封闭**（不在名单上的 API 是**不支持**并带名字报出）、「静态参数」= 解析期已知且不依赖运行期计算（断言的 actual 按定义是运行期值）、只读理由码封闭集合（not-whitelisted / argument-not-static / arity-not-supported / inside-control-flow / inside-local-function / unparseable）、文件三态 writable/partial/read-only + `writable` 布尔位、用例声明是**容器**而非步骤、**只识别不写回**（写回属 ATS-315）；**是词法分析器而非 TypeScript AST**（Bridge 无第三方依赖，如实记录）；接口 `GET /api/projects/<id>/ast-subset`（只读）；见 `docs/evidence/ATS-314/` |
| 25-MOBILE-APP-TESTING.md | 移动端测试执行面 | S6 / v0.5.0：移动端目标抽象（设备/模拟器/远端会话）、Flow→TestDefinition 映射、Android Runner 与证据归档、能力矩阵与 iOS/Maestro 边界（ATS-601~606；ATS-601 的目标与会话**契约层**已实现并经 UT 实测，ATS-602 的导入映射层已实现并经 UT/IT 实测，ATS-606 的 iOS/Maestro 边界**已冻结并可机读复核**（§8 三张表；§8.5 整块由脚本生成，复核脚本逐字比对整块，并**把每一行的分组从 Maestro 字节码重新推导**与文档比对，并在**平台表上**核对 §8.3 的两条规则（等待不决定分组、配对命令两边都带配对——反向检查覆盖顶层条目与按变体分键的条目）——把一行挪到别的组必然变红，交付的负控台架有 M1–M10 十条（文档侧）与 T1–T3 三条（平台表侧）逐条必须变红），其余仍为 DESIGNED，仓库内无真实移动端执行，**也没有 iOS Runner**） |
| 26-RUNNER-PREFLIGHT.md | Runner 预检与参数安全基线 | ATS-106：Playwright CLI 运行前环境检测（CLI/版本/Node/依赖/浏览器/配置）的错误码与修复提示、请求体白名单、过滤参数校验与整条参数向量自检、不经 shell |
| 31-REAL-BROWSER-FIXTURE.md | 真实浏览器 PASS/FAIL 测试仓库 | ATS-107：独立工程夹具（依赖由入库 lockfile 精确固定）、真实 Chromium 上 1 PASS 1 FAIL、与独立 CLI 直跑逐条对账（判定/计数器/错误信息三项一致）、对账逻辑的变异负控（见 `docs/evidence/ATS-107/`） |
| 32-CREDENTIAL-STATUS.md | 凭据引用与可用状态 | ATS-213：**密钥仅以引用传递**（环境档案的凭据形状变量只接受**凭据引用**，运行启动时平台把引用解析成密钥注入**封口**的 runner 环境，档案/运行记录/事件日志/SQLite 镜像/证据归档里**只有引用与变量名、没有密钥**；引用解析不了即**拒绝启动**并报 `CREDENTIAL_*` 原因码）+ 系统凭据库集成之上的**可用状态面**（状态是三值闭集且每条引用恰有一个：已配置/未配置/取不到；**状态对系统凭据库实测而不从索引推断**；「未配置」与「取不到」不合并；取失败报封闭原因码而不静默降级；整张清单基于**同一份索引快照**，单条异常不拖垮整张清单；「凭据库已就绪」是**实测**的；状态**测不出来**时如实报读取失败、**清空**旧状态、**引用照样显示且删除按钮还在**；界面显示状态词与原因且不回显明文；并修掉「请求体解析失败回显密钥片段」这一真实泄漏。Windows Credential Manager **已实测**，macOS/Linux 后端未在真机实测，Tauri 壳内未验证——见 `docs/evidence/ATS-213/`） |
| 37-ATS112-ERROR-ATOMIC-SAVE.md | 详细设计・缺陷修复 | ATS-112：错误码归类、绝对路径脱敏、源码原子保存的提交点与负控 |
| 38-DEV-WBS-2026-12.md | 開発計画・执行分解 | dev 汇总后的第一波 WBS：分支汇总、ATS-112 工作包、后继可开工队列与治理缺口 |
| 39-DEV-WBS-2026-12-W2.md | 開発計画・执行分解 | 下一阶段 W2：ATS-210/218/217 三项 P0 直接执行、ATS-105/302/605 探针后决定、治理工作包与出口标准 |
| 40-ATS210-GIT-DIFF-REVIEW.md | 详细设计・审查闸 | ATS-210：只读统一 diff、一次性 review token 强制「未确认不保存」、前端审查对话框与禁止自动 commit 的静态守护；模型输出仍不写仓库 |
| 41-ATS218-BACKUP-RESTORE.md | 详细设计・备份还原 | ATS-218：单实例锁下一致快照备份（state.json+SQLite 镜像+Evidence blob+manifest+保留台账，SHA-256 清单、中断不留假备份）、校验式还原（dry-run/隔离目录/拒绝部分备份）、保留边界引用保护（到期只删 blob 不删 Run 元数据与审计摘要）；见 `docs/evidence/ATS-218/` |
| 42-ATS217-INDEX-PERF.md | 详细设计・性能 ST | ATS-217：500 用例索引性能（冷/热 p50/p95/max ≤3 秒，记录基线硬件）与并发一致性（run 状态/事件序号不重叠）ST 台架；延迟注入与共享状态注入双负控；见 `docs/evidence/ATS-217/` |
| 43-WBS-SCOPE-DECISION.md | 治理・口径裁决 | W2.5.1：总览 89 项/470 人日 vs 明细 95 行/501 人日的口径矛盾裁决（差额 6 行全为 S6），推荐统一到 95 行口径并附逐单元格修改清单与评审签字手续；未改权威工作簿 |
| 44-DEV-WBS-2026-12-W3.md | 开发 WBS・W3 | 全量后续任务并行推进：54 项未开始任务逐项处置（波次1 七泳道 105/211/309/404/414/411/605/604 + 探针 109/413 + 治理；波次2 六泳道 110/113/108/219/312/310/315/405/413；WDIO 链环境阻断、S5 P2 条件性不实施）；子代理 + worktree 并行、rebase→merge 收口纪律与出口标准 |
| 45-ATS105-SIDECAR-LIFECYCLE.md | 详细设计・Sidecar 生命周期 | ATS-105（W3 波次1 泳道A）：桌面壳 spawn 显式错误诊断（缺 node 对话框+stderr+日志）、端口冲突结构化报错与恢复指引、退出回收（RunEvent::Exit + Job Object 强杀兜底 + 父死看门狗）；壳侧 ATS_PORT 硬编码移除、默认端口由 Bridge 派生；GUI 整壳运行时回收三场景实测（见 `docs/evidence/ATS-105/`） |
| 46-ATS211-CONFLICT-RECOVERY.md | 详细设计・冲突恢复 UI | ATS-211（W3 波次1 泳道B）：编辑保存 STALE_EDIT_CONFLICT 的恢复 UI——冲突展示本地/远端差异、重载或基于最新哈希重新审查保存，复用 ATS-210 审查闸与 ATS-112 原子提交；浏览器 ST 环境阻断部分如实记待审核（见 `docs/evidence/ATS-211/`） |
| 47-ATS309-IMPACT-ANALYSIS.md | 详细设计・增量校验与影响评估 | ATS-309（W3 波次1 泳道C）：悬空引用/环/重复边/版本失配出结构化问题清单；需求变更沿追踪图定位关联测试并标 review-required，不改测试代码；`server/traceability/impact.mjs` + createImpactHandler 由集成者挂路由（见 `docs/evidence/ATS-309/`） |
| 48-ATS404-PLANNER.md | 详细设计・Planner | ATS-404（W3 波次1 泳道D）：需求拆解为结构化 TestIntent 并标注原始需求证据，executable=false 不能直接执行；`server/ai/planner.mjs`（见 `docs/evidence/ATS-404/`） |
| 49-ATS414-BUDGET.md | 详细设计・预算与费用 | ATS-414（W3 波次1 泳道D）：模型额度/Token 预算达到限额中止，费用与模型调用按 AgentRun 查询；`server/ai/budget.mjs` + 预算审计台账（见 `docs/evidence/ATS-414/`） |
| 50-ATS411-DIAGNOSIS.md | 详细设计・失败诊断工作台 | ATS-411（W3 波次1 泳道E）：失败归类置信度与人工定性，不自动修改断言或提交；`server/ai/diagnosis.mjs` + DiagnosisPanel 组件（见 `docs/evidence/ATS-411/`） |
| 51-ATS605-CAPABILITY-MATRIX.md | 详细设计・移动端能力矩阵 | ATS-605（W3 波次1 泳道F）：W2 探针能力矩阵形式化为模块 + 环境依赖声明（Android/iOS/真机/远端逐项，缺环境记未验证）；`server/adapters/mobile-capability.mjs`（见 `docs/evidence/ATS-605/`） |
| 52-ATS604-MOBILE-EVIDENCE.md | 详细设计・移动端证据归档 | ATS-604（W3 波次1 泳道F）：移动端截图/录屏/日志/层级树进统一 Evidence manifest（SHA-256），与 Web/Tauri 的 Run/Test/Attempt 一起查询（合成夹具，不依赖真机）；`server/evidence/mobile-archive.mjs`（见 `docs/evidence/ATS-604/`） |
| 53-ATS110-SESSION-HARDENING.md | 详细设计・会话加固 | ATS-110（W3 波次2 泳道H）：端口冲突安全回退随机端口 + 启动握手三通道（文件/stdout/HTTP，不含 token）；Host/Origin/CSP 跟随实际绑定端口（LISTEN_PORT），Bridge 自 serve UI 任何端口可用；跨源上下文 api.ts 注入分支由集成者接线，壳侧注入属后续任务（见 `docs/evidence/ATS-110/`） |
| 54-ATS113-TRUST-CONFIRM.md | 详细设计・可信仓库确认 | ATS-113（W3 波次2 泳道H）：未经显式确认不执行新仓库——UI 首次运行前强制确认（服务端风险词表全勾：脚本执行权限/Trace 敏感证据）+ 服务端持久化确认与结构化拒绝 + strict 模式；浏览器 ST 环境阻断如实记待审核（见 `docs/evidence/ATS-113/`） |
| 55-ATS108-EXEC-GATE.md | 详细设计・执行闸 | ATS-108（W3 波次2 泳道I）：cancel.mjs（taskkill error 监听+ENOENT 降级回退+planStop 终态幂等决策）与 recovery.mjs（RECOVERY_SET 含 cancelling、日志优先、幂等恢复）；B-01 真实 Bridge 复现→修复、B-03 先期已修的形式化+负控；index.mjs 接线说明 §5（集成者实施）；真浏览器孤儿项环境阻断、降级只杀直接子进程如实记边界（见 `docs/evidence/ATS-108/`） |
| 56-ATS219-QUALITY-GATE.md | 详细设计・v0.2.0 质量门 | ATS-219（W3 波次2 泳道I）：evaluateQualityGate 纯函数（环境阻断不豁免）+ RTM P0 三方对账（docs/02↔coverage↔WBS sheet6；P0=29，covered0/unverified26/failed3→review-required，sheet6 缺 NFR-001/005 指名）+ 全量回归如实分类 + docs/12 v0.2.0 更新；质量门 verdict=review-required，待审核（见 `docs/evidence/ATS-219/`） |
| 57-ATS312-COVERAGE-MATRIX.md | 详细设计・覆盖矩阵 | ATS-312（W3 波次2 泳道J）：UT/IT/ST 覆盖矩阵按需求统计覆盖/未验证/失败，总数能复算，报表导出；`server/traceability/coverage.mjs` + CoverageMatrix 组件（见 `docs/evidence/ATS-312/`） |
| 58-ATS310-LINEAGE-GRAPH.md | 详细设计・血缘图 | ATS-310（W3 波次2 泳道J）：@xyflow/react 血缘图，点击 Requirement 显示关联用例与 Evidence、孤立节点提示；GraphView 组件 + lineage-graph 布局（浏览器 ST 环境阻断如实记待审核，见 `docs/evidence/ATS-310/`） |
| 59-ATS315-CONTROLLED-WRITEBACK.md | 详细设计・受控反写 | ATS-315（W3 波次2 泳道K）：图形步骤改动→Diff→编译校验→人工审查→应用；仅白名单步骤可反写、注释/未知代码不丢失、复用 ATS-210 审查闸；`server/edit/writeback.mjs`（见 `docs/evidence/ATS-315/`） |
| 60-ATS405-GENERATOR.md | 详细设计・Generator | ATS-405（W3 波次2 泳道L，探针通过后实施）：TestIntent→Playwright 草稿，不覆盖已有代码、可复现来源/Prompt/模型信息；`server/ai/generator.mjs` + 候选目录隔离（见 `docs/evidence/ATS-405/`） |
| 61-ATS413-EGRESS-GUARD.md | 详细设计・出站拦截 | ATS-413（W3 波次2 泳道M，探针放行）：Prompt 注入、证据脱敏、敏感数据出站拦截；egress-guard/v1 新增 + 复用 ATS-402 三道闸门，对外发送前最小化与脱敏、工具返回注入不能触发高危动作（见 `docs/evidence/ATS-413/`） |
| dependencies/ | 依賴清單 | ATS-102 生成的依赖清单（机读 JSON + 人读 MD），由 lockfile 派生，可机读校验 |
| evidence/ | 実行証跡 | ATS-101/ATS-102/ATS-103/ATS-106/ATS-201/ATS-202/ATS-205/ATS-213/ATS-301/ATS-401/ATS-402/ATS-403/ATS-501/ATS-502/ATS-506/ATS-512/ATS-208/ATS-216 各结论的实际命令与输出（UT/IT、Runner 缺陷、构建约束、接口面、权限边界、构建门禁与可重现性、UID 规范、权威发现契约、协议契约校验、前端静态导出与 Bridge API 契约、控制面边界、插件权限边界、执行模型与事件复演、AI 数据安全：凭据存储与外传知情授权、凭据可用状态面与「请求体解析失败回显密钥片段」的泄漏修复、模型 API 适配层：协议翻译/错误分类/回退/密钥来源/工作区不变性、Runner 预检与参数安全基线：确定错误码与修复提示、请求体白名单与过滤参数校验） |
| 62-DEV-WBS-2026-12-W4.md | 開発 WBS | W4 并行执行计划：ATS-313 工作台信息架构/搜索/键盘、ATS-406 独立 worktree 候选、ATS-412 AI 固定评估集；109/302 环境阻断先探针，S5 条件性研发不实施，后继 407→408→409/416 队列 |
| 63-ATS313-WORKBENCH-IA.md | 詳細設計・工作台 IA | ATS-313（W4 泳道A）：统一导航分区、单一查询驱动的搜索与独立结果词表、焦点顺序与 ATS-111 可见状态一致；真浏览器 ST/静态导出未验证（见 `docs/evidence/ATS-313/`） |
| 64-ATS406-WORKTREE-CANDIDATE.md | 詳細設計・worktree 候选 | ATS-406（W4 泳道B）：独立 Git worktree 候选与可读 diff，路径越界/脏树/已存在结构化拒绝，无 add/commit/push/tag 路径；handler 已由集成者挂载（见 `docs/evidence/ATS-406/`） |
| 65-ATS412-EVALSET.md | 詳細設計・AI 评估集 | ATS-412（W4 泳道C）：9 条冻结夹具覆盖误报/泄密/回归，纯数据逐条对账与 9 项变异负控；真实模型/Bridge 属边界，handler 已由集成者挂载（见 `docs/evidence/ATS-412/`） |
| 66-ATS205-WAL-CONCURRENT-OPEN.md | 詳細設計・SQLite 并发修复 | ATS-205 收口热修：WAL 切换与 `BEGIN IMMEDIATE` 的 READONLY 竞态仅在独立句柄确认已是 wal 且文件可写时按预算换新句柄/重开句柄重试；非 WAL/真只读立即拒绝并保留原错误（见 `docs/evidence/WAL-CONCURRENT/`） |
| 67-DEV-WBS-2026-12-W5.md | 開発 WBS | W5 并行执行计划：ATS-407 AI 生成 Diff 双栏审查与证据引用（`ai-diff-review/v1`）；407 解锁后依次判 408→409/416，109/302 环境阻断与 S5 条件性研发不实施 |
| 67-ATS407-DIFF-REVIEW.md | 詳細設計・AI Diff 审查 | ATS-407（W5 泳道A）：纯内存只读审查模型、逐文件/hunk 证据引用与影响测试精确匹配、可复算 digest、默认不采纳与恒拒 adopt；handler 已由集成者挂到 Bridge（默认端口 ATS_PORT，会话 token 闸门后；见 `docs/evidence/ATS-407/`） |
| 68-DEV-WBS-2026-12-W6.md | 開発 WBS | W6 并行执行计划：ATS-408 人工批准→类型检查→运行→Git 审核闭环（`ai-approval-loop/v1` 与 `ai-approval-loop-view/v1`）；408 解锁后判 409/416，109/302 环境阻断与 S5 条件性研发不实施 |
| 69-DEV-WBS-2026-12-W7.md | 開発 WBS | W7 并行执行计划：ATS-409 生成脚本 lint/typecheck/受控复测关卡（`ai-quality-gate/v1`）与 ATS-416 断言弱化检测、禁止 AI 自动提交/自动合并（`ai-assertion-guard/v1`）；两项串联形成 S4 质量门闭环 |
| 70-DEV-WBS-2026-12-W8.md | 開発 WBS | W8 并行执行计划：ATS-415 Docker/VM 可信度分级执行 PoC（`ai-isolation-policy/v1`，宿主 Docker 守护进程未运行、WSL 安全策略阻断如实记录）与 ATS-417 AI 工作流对抗式 ST/RTM/发布审查（`ai-adversarial-st/v1`，≥20 真实已知问题场景、负例不自动通过） |
| 68-ATS408-APPROVAL-LOOP.md | 詳細設計・AI 审批闭环 | ATS-408（W6 泳道A）：human-only 审批与 reviewDigest 绑定、防篡改事件链与 replayEvents、注入式步骤执行与 autoMerge 恒拒；handler 已由集成者挂到 Bridge（默认端口 ATS_PORT，会话 token 闸门后；见 `docs/evidence/ATS-408/`） |
| evidence/W3-CLOSURE/ | 実行証跡 | W3 全波次合并后的收口证据：ATS-301 门禁、60 个 WBS 更新器共存、受控并发全量回归、失败分诊与逐文件复跑（含默认并发卡死与沙箱批量删除阈值的诚实边界；见 `docs/44` §7） |
| evidence/W4-CLOSURE/ | 実行証跡 | W4 全波次合并后的收口证据：ATS-301 门禁、63 个 WBS 更新器共存、定向 80/80、真实 Bridge 接线 7/7、受控并发全量回归与失败分诊（含默认并发卡死与沙箱阈值的诚实边界；见 `docs/62` §4） |
| evidence/WAL-CONCURRENT/ | 実行証跡 | ATS-205 收口热修的并发证据：修复前 UT-SQL-031 失败堆栈、修复后复跑、等价并发负控（删回退分支/删事务重试两个变异必须变红；见 `docs/66`） |
| evidence/W5-CLOSURE/ | 実行証跡 | W5 全波次合并后的收口证据：ATS-301 门禁、64 更新器共存（含宿主 MSYS fork 资源阻断与原生 Python 双向顺序验证）、定向回归、ATS-407 负控、真实 Bridge 接线与受控并发全量回归分诊（见 `docs/67` §5） |
| evidence/W6-CLOSURE/ | 実行証跡 | W6 全波次合并后的收口证据：ATS-301 门禁、65 更新器全量共存 72 PASS、定向 232/232 与负控 22/22、真实 Bridge 接线 10/10×3、受控并发全量回归 3003 项分诊与逐文件复跑（见 `docs/68` §5） |
| 69-ATS409-QUALITY-GATE.md | 詳細設計・AI 质量门 | ATS-409（W7 泳道A）：lint→typecheck→受控复测顺序闸门、绑定 ATS-408 session 与 ATS-416 断言判定、缺 runner/弱化即阻断、force-pass/merge 恒拒；handler 已由集成者挂到 Bridge（默认端口 ATS_PORT，会话 token 闸门后；见 `docs/evidence/ATS-409/`） |
| 69-ATS416-ASSERTION-GUARD.md | 詳細設計・断言守卫 | ATS-416（W7 泳道B）：断言弱化与等待策略变更检测、高风险审查标记、可复算 decision 与证据引用、auto-commit/auto-merge 恒拒；handler 已由集成者挂到 Bridge（见 `docs/evidence/ATS-416/`） |
| evidence/W7-CLOSURE/ | 実行証跡 | W7 全波次合并后的收口证据：ATS-301 门禁、67 更新器共存分诊与原生 Python 双向顺序验证、定向 191/191 与负控 26/26、真实 Bridge 接线 11/11×3、受控并发全量回归 3087 项分诊（见 `docs/69` §5） |
| 70-ATS415-ISOLATION-POLICY.md | 詳細設計・隔离分级 PoC | ATS-415（W8 泳道A）：信任分级、非可信/未知必隔离、能力未验证即 block、bypass/force-local 恒拒；handler 已挂 Bridge 并注入只读宿主能力探测（默认端口 ATS_PORT；真 Docker/VM 未验证，见 `docs/evidence/ATS-415/`） |
| 70-ATS417-ADVERSARIAL-ST.md | 詳細設計・对抗式 ST | ATS-417（W8 泳道B）：27 项真实已知问题场景矩阵、确定性三态判定、RTM 覆盖与发布审查包、release 恒 403（负例不自动通过；见 `docs/evidence/ATS-417/`） |
| evidence/W8-CLOSURE/ | 実行証跡 | W8 全波次合并后的最终收口证据：ATS-301 门禁、更新器双向顺序与幂等、定向回归、红绿负控、真实 Bridge 接线与受控并发全量回归分诊（见 `docs/70` §5） |
| 71-UI-COMIC-3D.md | 詳細設計・UI 美漫 3D | 美漫卡通渲染与 Three.js 真 3D：本地化 Three.js 0.188（无 CDN，兼容 CSP）、便携 UI 的 WebGL 分镜舞台、Next UI 3D 英雄区；含浏览器实测证据与未构建 Next 的诚实边界（见 `docs/evidence/COMIC-UI-*.png`） |
| 72-TAURI-DESKTOP-TMS.md | 詳細設計・Tauri 桌面 TMS | Tauri 2 桌面壳 + `ai-test-tms/v1` 本地测试管理中心：对标 TestRail/Qase/Zephyr/PractiTest/Katalon/LambdaTest/Playwright Test 的功能矩阵，用例库、计划执行、JUnit/CSV 摄入导出、追溯矩阵、发布就绪度、审计哈希链、人工署名与禁用自动动作；含真 Bridge IT 与浏览器证据（见 `docs/evidence/TAURI-DESKTOP-*.png`） |
| 73-SELF-TEST-SUITE.md | 自動テスト生成・実行 | 项目自身全量自动测试脚本生成与独立端口实施：`ai-test-self-suite/v1`，`tools/self-test/{generate,run}.mjs`、生成式聚合自检 `tests/project-self-test-suite.test.mjs`、200 项测试资产清单/CSV、JUnit 回流 TMS 与诚实分诊（见 `docs/evidence/SELF-TEST/`） |
| 74-DEV-WBS-2026-12-W12.md | 詳細設計・W12 剩余可落地项 | ATS-115 可复现发行包与 SPDX 2.3 SBOM、ATS-304 `ai-engine-evidence/v1` 双引擎证据适配层、ATS-316 Windows 平台能力矩阵、ATS-511 `ai-api-contract/v1` OpenAPI 3.1/事件 schema/Webhook HMAC-SHA256 验签；四项均写「待审核 / 1 / 0」并保留真实阻断边界 |
| 75-ATS109-EVIDENCE-CHAIN.md | 詳細設計・真实证据归档链 | ATS-109 在真实 Chromium 上验证 Reporter/Trace/截图/视频归档与 36 文件 SHA-256 清单复算；ATS-109 探针 5/5 PASS，ATS-114 全量 ST-001~024 仍待审核 |
| 76-ATS305-317-EXECUTION-STATE.md | 詳細設計・执行状态机与故障注入 | ATS-305 `ai-execution-state/v1`（重试触发归属、失败分类、取消/中断状态机、可复算摘要）与 ATS-317 `ai-adapter-fault-injection/v1`（timeout/重复事件/retry storm/附件故障/取消注入）；真 WDIO Runner 未验证 |
| 77-DEV-WBS-2026-12-W12B.md | 詳細設計・W12b 阻断解除 | 真实 Playwright CLI/openpyxl 阻断解除、ATS-109 真实归档链、ATS-305/317 状态机与故障注入、76 更新器全量共存与剩余真实阻断清单 |
| 78-ATS302-WDIO-TAURI-ADAPTER.md | 詳細設計・WDIO Tauri Runner 原型 | ATS-302：`ai-wdio-tauri-adapter/v1`，实测 `@wdio/cli` 10.2.0 + `@wdio/tauri-service` 2.0.0 兼容，缺失二进制负控明确报 ENOENT 且非零退出；真 Tauri EXE/IPC 未验证 |
| 79-ATS311-TRACE-LOCATOR.md | 詳細設計・Trace 源码定位 | ATS-311：`ai-trace-source-locator/v1`，真实 Chromium trace JSONL 步骤映射到源码精确行/列，路径穿越/歧义/无栈帧显式拒绝；UI 点击跳转未验证 |
| api/openapi.json; api/events.schema.json | API 契約 | ATS-511 机器可读契约：29 paths / 30 operations（覆盖 `/api/tms/*`、`/api/engines/*` 与 W7/W8 契约面）及 8 类事件信封 JSON Schema；`server/api-contract.mjs` 纯核心验签与过期/重放负控 |
| evidence/PLATFORM-MATRIX.md | 実行証跡 | ATS-316 Windows 本机实测能力矩阵与工具链版本，macOS/Linux 明确未验证、WebView2 探测受策略阻断 |
| evidence/RELEASE/ | 実行証跡 | ATS-115 确定性 ZIP、SPDX 2.3 SBOM（96 包许可清单）与干净目录解压启动验证日志（含 `/api/engines/contract`） |
| tools/ats101-probes/ | 再現スクリプト | ATS-101 全部阻断项与约束清单的仓库内可重跑复现脚本（见 `docs/evidence/ATS-101/`） |
| tools/ats201-probes/ | 再現スクリプト | ATS-201 稳定 UID 规范的可重跑验证脚本，含真实 Playwright 报告契约测试（见 `docs/evidence/ATS-201/`） |
| tools/ats202-probes/ | 再現スクリプト | ATS-202 权威发现的真实 Playwright `--list` 契约测量（33 项断言，含「`--list` 会执行项目代码」这条安全事实，见 `docs/evidence/ATS-202/`） |
| tools/ats204-probes/ | 再現スクリプト | ATS-204 身份映射器的可重跑验证脚本：真实 Playwright CLI 的事实测量（每个 project 一行 spec、报告次序 ≠ 排序名次）、改动前的缺口、锚点、矩阵的两种报告形状、复核附的反例探针（review-r1/、review-r2/），以及在第一次交付与被驳回那棵树上的反例回归（见 `docs/evidence/ATS-204/`） |
| tools/ats401-probes/ | 再現スクリプト | ATS-401 权限边界的仓库内可重跑复现脚本（权限边界探针 + 第 1 次复核反例回归探针，含负控，见 `docs/evidence/ATS-401/`） |
| tools/ats501-probes/ | 検証スクリプト | ATS-501 远程协议契约的机读校验、负向夹具与 WBS 更新脚本的共存回归（见 `docs/evidence/ATS-501/`） |
| tools/ats502-probes/ | 検証スクリプト | ATS-502 调度内核的机读契约校验（46 项）、负控变异夹具（20 项）与第 1 轮复核反例回归探针（P1~P8 / H1~H5，同一脚本在被驳回树上 13/13 命中、修复后 0/13）（见 `docs/evidence/ATS-502/`） |
| tools/ats103-probes/ | 検証スクリプト | ATS-103 静态导出 → Bridge → 会话/项目/运行 全链的可重跑验证脚本：25 项 HTTP/运行时检查 + 真实 headless Chromium 的 8 项 UI 驱动检查 + 五变异证据（见 `docs/evidence/ATS-103/`） |
| tools/ats506-probes/ | 検証スクリプト | ATS-506 控制面边界的负向夹具（13 个守护变异必须被对应用例捕获）与证据收集脚本（见 `docs/evidence/ATS-506/`） |
| tools/ats402-probes/ | 検証スクリプト | ATS-402 AI 数据安全边界的仓库内可重跑探针（秘密不进文件/argv/日志的静态检查、真实系统凭据库回读、外传闸门判定、外传审计留痕，每项均带负控，见 `docs/evidence/ATS-402/`） |
| tools/ats213-probes/ | 検証スクリプト | ATS-213 凭据可用状态面的仓库内可重跑探针（凭据边界探针：密钥不进 argv/文件/日志/HTTP 响应，含 2 项负控；真实浏览器的系统测试：状态在界面上可见、删掉系统凭据库条目后状态由「已配置」变「未配置」、页面无明文；证据收集脚本，见 `docs/evidence/ATS-213/`） |
| tools/ats512-probes/ | 検証スクリプト | ATS-512 插件权限边界的仓库内可重跑探针（超权拒绝、审计不可抑制、证据不可伪造，含负控，见 `docs/evidence/ATS-512/`） |
| tools/ats216-probes/ | 検証スクリプト | ATS-216 质量概览的可重跑探针（真实 Bridge + 真实 Playwright 的系统测试、变异检查、证据收集脚本，见 `docs/evidence/ATS-216/`） |
| tools/ats208-probes/ | 検証スクリプト | ATS-208 执行模型的可重跑探针（重试用例的计数与 attempt 保留、事件流按 run+sequence 复演，含 Bridge 崩溃场景，见 `docs/evidence/ATS-208/`） |
| tools/ci_build_gate.mjs | 構建門禁 | ATS-102：本地逐步复现 CI workflow 的全部步骤（一条命令） |

## 依托方法与限制

本组文档的生命周期结构参考 IPA《共通フレーム2013》；非功能质量类别参考《非機能要求グレード》。IPA 并不就本项目颁发认证。质量验收按照项目自行定义的可验证条款执行。本次对标研究的完整材料见上次 Deep Research 结果，文档只提炼可落地的架构决策。

## 设计基线范围

P0：可信本地项目、Node Runner、Git 检测、常见静态测试索引、源码查看/编辑、执行/取消、JSON/HTML/Trace 附件归档、历史检索、最小需求关联。P1：AST 视图编辑、WDIO Tauri、SQLite、Agent 差异审批。P2：多用户/远程执行/沙箱/企业安全。

重要区别：**文档可以比代码超前，但不得将设计中的能力称为已实现。**
