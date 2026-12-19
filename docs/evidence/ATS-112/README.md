# ATS-112 证跡 / Evidence

> **任务**：ATS-112 ｜ 错误归类、绝对路径脱敏、源码原子保存
> **设计书**：`docs/37-ATS112-ERROR-ATOMIC-SAVE.md`
> **采集入口**：`bash tools/ats112-probes/collect-evidence.sh`
> **证据树**：`12ca75f5ea06bf23f73921f9dae267d3ab82be55`（Node v22.23.4 / win32 x64）

---

## 1. 每一份日志是什么

每份日志都是命令的**实际输出**，头部写明描述的是哪棵树（commit / node / platform）。没有树的数字会随别人改动同一棵树而过期。

| 日志 | 内容 | 实测 |
|---|---|---|
| `01-node-test-ats112-errors.log` | 核心契约 UT：两个路径错误码、rename 保存、无操作保存、过期哈希、提交点负控、附件 404 | 6/6 通过 |
| `02-node-test-ats112-api.log` | 真实 Bridge 上的 HTTP IT：四个错误码、响应不含宿主路径 | 6/6 通过 |
| `03-node-test-ats112-mutation.log` | **变异负控**：从 `server/core.mjs` 副本删掉提交前复检后，过期写入必须赢 | 1/1 通过 |
| `04-node-test-error-scope-regression.log` | ATS-401/512/402 三个已冻结错误映射作用域回归 | 64 项，60 通过 / 0 失败 / 4 跳过 |
| `05-ats301-gate.log` | WBS helper 回归、ADR `path:line` 引用、端口审计 | `RESULT: OK`（三项） |
| `06-checksums.log` | 清单校验：1130 条，0 不匹配，0 漏列/多列 | `RESULT: OK` |

## 2. 负控守着什么

`UT-CORE-112-05` 在提交前复检时注入一次外部写入；未变异的代码必须抛 `STALE_EDIT_CONFLICT`，且外部内容不被覆盖。`03-node-test-ats112-mutation.log` 把 `server/core.mjs` 的整个副本拷到临时目录并删掉那一行复检，随后同样的场景必须让"过期内容"赢——证明这条检查真的在守 rename 提交点，而不是一句注释。

## 3. 已知边界

- **全量 `npm test` 并非全绿**：2079 项中 2019 通过、52 跳过、8 失败。其中 4 项 ATS-203 ST 要求本机安装 Playwright CLI（当前缺失），3 项 ATS-308 变异测试的源码锚点在 ATS-314 合入后已过期，1 项 AI 适配器超时在并发负载下偶发。这 8 项在改动前的提交 `fc517cc` 上同样失败（已用临时工作树复跑验证），不是 ATS-112 引入。
- 本任务**不修** B-03（`cancelling` 状态恢复缺失）、不引入多实例 state 写锁。
- `NOT_A_DIRECTORY` / `RUN_NOT_ACTIVE` 的错误码由消息文本识别（历史抛点没有设置 `code`）；调用方应按 `error` 字段分支，不解析消息文本。
