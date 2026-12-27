# W6 收口证据索引（ATS-408）

- 基线：`4e45249`（W5 收口）；W6 计划与契约 `99b9562`；收口 tree 以各日志 provenance 头的 commit 锚点为准。
- 环境：Windows / `win32` / Node `v22.23.4`；日志头记录实测时的 HEAD、node 与 platform。

| 文件 | 内容 |
|---|---|
| `01-ats301-gate.log` | ATS-301 三项门禁（WBS 共享单元格合并、ADR `file:line` 引用、端口审计）——`RESULT: OK` |
| `02-wbs-updater-targeted.log` | 原生 Python 双向顺序/幂等验证：ATS-313/406/407/408/412 正反顺序 `sheet2.xml` SHA-256 一致、ATS-408 幂等、五个标记各恰一次 |
| `02b-full-updater-coexistence.log` | 65 更新器全量共存脚本（`OPENBLAS_NUM_THREADS=1`）：72 PASS，`RESULT: OK -- the 65 WBS updaters coexist, are idempotent, do not undo`，总览派生与缓存一致 |
| `03-targeted-regression.log` | 定向非变异回归 `232/232`（W6/W5/W4 接线、ATS-408 模型/视图/IT、ATS-111/313、ATS-407、ATS-406、ATS-412、SQLite） |
| `03b-w6-mutation.log` | ATS-408 红绿成对负控 `22/22`（模型 M1–M12 + 视图 M1–M9 与 GREEN 基线） |
| `04-w6-integration.log` | 真实 Bridge 接线回归 `10/10` 连续三次：token 闸门、human-only contract、auto-merge 恒 403、真实 ATS-405→406→407→408 会话、自审/旧摘要拒绝、缺执行器 400 无静默通过、事件链、UI 挂接与七目的地不变 |
| `05-full-regression-c2-isolated.log` | 全量受控并发（`--test-concurrency=2`，隔离本机已知 ATS-105 强杀卡死与安全删除阈值套件）：`3003 / 2941 pass / 7 fail / 55 skipped`；7 项失败逐条见 `06` 分诊 |
| `06-targeted-reruns.log` | 失败项与排除项逐文件复跑：ATS-412 evalset IT `4/4`、runner `4/4`、ATS-105 四文件 `24/24` 全绿；其余失败均为环境阻断（见下） |

## 全量 7 项失败分诊（真实缺陷 0）

| 失败 | 原因 | 复跑 / 结论 |
|---|---|---|
| `ats412-evalset-it.test.mjs` temp dirs | 并发 2 下其他用例在 `os.tmpdir()` 短暂残留 `ats412-evalset-*` 目录，导致 `before=1, after=0` | 单跑 `4/4` 绿；并发隔离 flake，非产品缺陷 |
| `runner.test.mjs` IT-RUN-MOCK-002 | 宿主资源压力下 `run timeout` | 单跑 `4/4` 绿；资源压力 flake，非产品缺陷 |
| `ats203-regression-dataset.test.mjs` 4 项 ST | `PLAYWRIGHT_NOT_INSTALLED`，权威 `--list` 不可用而回退静态索引 | 单跑仍 4 项失败；真实 Playwright CLI 工具链阻断（ATS-203/109/302 同因） |
| `ats113-bridge-it.test.mjs` 清理 | `SAFE_DELETE_BULK_CONFIRM_REQUIRED`（count=99 > threshold=50） | 宿主 safe-delete 批量阈值，非产品缺陷 |
| `ats110-mutation` / `ats113-mutation` 各 1 项 | 同上，scratch 批量删除阈值 | 归属宿主工具链限制，延续 W3–W5 边界 |

## 集成侧修复

1. **审批步骤原子性**：`server/ai/approval/handler.mjs` 原先在确认 `runners[step]` 存在之前就写入 `step-started` 事件；缺少执行器时返回 400 `APPROVAL_LOOP_STEP_UNAVAILABLE` 却把会话留在 `typecheck-running` 卡死。现调整为先校验状态与执行器、再提交事件；`tests/ats408-approval.test.mjs` UT-14 相应断言 400 后状态仍为 `approved`。
2. **接线传输稳健性**：`tests/w6-integration-routes.test.mjs` 沿用 W5 的仅针对 Windows 回环 socket 传输错误的有界重试，从不重试已收到的 HTTP 状态，附 `serverStderr` 诊断。

## 诚实边界

- 真浏览器 ST、Next 静态导出、屏幕阅读器/对比度实测未验证；真实外部模型与凭据未验证。
- Bridge 默认挂载 `createApprovalLoopHandler({runners:{}})`，不注入命令执行器；真实 `node --check` / `node --test` / 只读 `git` 审计由泳道 A 注入式全链 IT 实测，真实 Bridge 上的步骤请求如实返回 400 `APPROVAL_LOOP_STEP_UNAVAILABLE`（无静默通过）。
- `CHECKSUMS.sha256` 使用等价 4 进程 `git cat-file --batch` + `hash-object --stdin-paths` + `ls-tree -r -z` 口径重算并独立反验（原逐文件生成器 3×N 子进程在本机页面文件压力下报 `WinError 1455`）。
- 仓库早期非 W6 文件的 `.quality` 历史哈希漂移未批量重算（延续 W4/W5 边界）。
