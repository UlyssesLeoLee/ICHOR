# Test Design: `tools/ats217-probes/` 与 `tests/ats217-*.mjs`

Source: `tools/ats217-probes/st-ats217.mjs`、`tools/ats217-probes/lib-ats217.mjs`、`tools/ats217-probes/mutate-server.mjs`、`tests/ats217-index-perf.test.mjs`、`tests/ats217-concurrency.test.mjs`

设计依据：`docs/42-ATS217-INDEX-PERF.md`（先于实现提交）。源文件在实现 commit 交付。

## Test Strategy

- 全部测试走**真实 Bridge**：`spawn node server/index.mjs`，`freePort()` 取端口经 `ATS_PORT` 注入，`ATS_DATA_DIR` 隔离数据目录，cwd 为 worktree 根。不硬编码端口。
- 500 用例夹具复用 ATS-214 生成方式（50 文件 × 10 用例，互不相同的用例体），`node_modules` 以 JUNCTION 指向真实 `@playwright/test`。
- 性能断言只作用于 Bridge 静态索引路径（冷/热 max ≤3000ms）；权威路径数字作为 INFORMATIONAL 完整记录。
- 并发判据（UID/序号/status）见设计文档 §3；同一 Bridge 下 4 个独立项目同时各跑一个 run。
- **变异负控**施加在 scratch 的 server 副本上（真实源码不动）：`index-delay` 必须让性能断言变红；`shared-event-seq` 必须让并发断言变红；恢复后必须变绿。注入锚点不唯一命中即报错，防止假绿。
- 缺真实 CLI 时：静态性能测试照跑；权威测量与并发测试跳过并写明原因，不冒充通过。

## Test Cases

| Case ID | Input / Setup | Expected Outcome | Test Location |
| --- | --- | --- | --- |
| ST-ATS217-PERF-COLD | 新 Bridge + 新注册 500 用例项目，首次 GET /tests（未信任，静态） | 200；恰 500 条；耗时 ≤3000ms | `st-ats217.mjs` / `tests/ats217-index-perf.test.mjs` |
| ST-ATS217-PERF-HOT | 同 Bridge 同项目连续 10 次 GET /tests | 每次都 500 条；p50/p95/max 记录；max ≤3000ms | 同上 |
| ST-ATS217-PERF-AUTH | 标记可信后 GET /tests（冷 + 热×3，真实 CLI --list） | discovery=authoritative、outcome=OK、500 条；耗时如实记录（INFORMATIONAL，不作预算断言） | `st-ats217.mjs` |
| ST-ATS217-CONC-UID | 4 项目并发各 1 run（各选 m00 的 10 条） | run id 两两不同；selectionUids ⊆ 各自目录；跨 run 选中集不相交；attempts.testUid ⊆ 各自选中集 | `st-ats217.mjs` / `tests/ats217-concurrency.test.mjs` |
| ST-ATS217-CONC-SEQ | 同上 | 每项目首 run seq=1；每 run /replay gaps=[] duplicates=[] unsequenced=[]；(runId,seq) 全局唯一；state 事件序号列与日志一致 | 同上 |
| ST-ATS217-CONC-STATUS | 同上 + 运行中对同一项目再次提交 run | 4 run 终态 passed；/replay agrees=true valid=true；重复提交被 409 PROJECT_ALREADY_RUNNING 拒绝 | 同上 |
| ST-ATS217-HW | ST 启动时 | JSON 与日志头含 platform/arch/osRelease/cpuModel/cores/totalMemGB/node 与 commit 锚点 | `st-ats217.mjs` |
| NEG-ATS217-DELAY | server 副本注入 4000ms 索引延迟，--only perf | PERF-INDEX-BUDGET: FAIL（冷/热 >3000ms），退出码非 0 | `mutate-server.mjs` + `st-ats217.mjs` |
| NEG-ATS217-SHARED | server 副本 nextEventSeq 改共享计数器，--only concurrency | CONCURRENCY-NO-OVERLAP: FAIL（事件流 gaps 非空），退出码非 0 | 同上 |
| NEG-ATS217-RESTORE | 未变异真实 server 复跑完整 ST | 两条断言恢复 PASS，退出码 0 | `st-ats217.mjs` |
| UPD-ATS217-GATE | 更新器读证据日志 | 两条 PASS + 实测数字齐备才写入第 38 行（已完成/100%/剩余0）；缺日志/缺数字/FAIL 拒绝；幂等；总览由 totals() 派生 | `tools/update_wbs_ats217.py` |