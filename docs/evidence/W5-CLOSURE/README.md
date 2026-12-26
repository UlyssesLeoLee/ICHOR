# W5 收口证据索引（ATS-407）

- 基线：`b1a290e`（W5 计划与 `ai-diff-review/v1` 契约）；收口 tree 以各日志 provenance 头的 commit 锚点为准。
- 环境：Windows / `win32` / Node `v22.23.4`；日志头记录实测时的 HEAD、node 与 platform。

| 文件 | 内容 |
|---|---|
| `01-ats301-gate.log` | ATS-301 三项门禁（WBS 共享单元格合并、ADR `file:line` 引用、端口审计）——`RESULT: OK`；含测试残留清理后的复核 |
| `02-wbs-updater-coexistence.log` | 64 更新器全量共存脚本首次运行：71 PASS，但宿主内存紧张导致 Python/OpenBLAS 分配失败，如实记 `RESULT: MISMATCH`（非更新器逻辑错误） |
| `02b-wbs-updater-coexistence.log` | `OPENBLAS_NUM_THREADS=1` 低线程重跑：order A 全绿、幂等/总览派生/标记保留全绿，order B 末段 2 次 MSYS fork `Win32 error 299` 进程失败 |
| `02c-wbs-updater-targeted.log` | 原生 Python 定向共存/幂等验证：ATS-313/406/407/412 正反顺序 `sheet2.xml` SHA-256 完全一致、`【ATS-407】` 标记恰一次、二次运行字节不变 |
| `03-targeted-regression.log` | 定向非变异回归 `201/201`（W5/W4 接线、ATS-407 模型/视图/IT、ATS-313/111、ATS-406、ATS-412、SQLite） |
| `03b-w5-mutation.log` | ATS-407 红绿成对负控 `23/23`（模型 M1–M12 + 视图 M1–M10 与两条 GREEN 基线） |
| `04-w5-integration.log` | 真实 Bridge 接线回归 `8/8` 连续三次；token 闸门、contract、adopt 恒 403、真实 ATS-405→406→407 链路、digest 复算、无绝对路径泄漏、UI 挂载与七目的地不变 |
| `05-full-regression-c2.log` | 全量 `--test-concurrency=2`：在 `IT-105-06` 强杀 Bridge 后卡死（与 W3/W4 同机现象一致），已停止并如实记录 |
| `05b-full-regression-batched.log` | 分 9 批受控并发：批 1 的 7 项失败均为 `ats110-mutation` 副本清理触发 safe-delete 阈值；批 2 起受宿主资源压力放缓，停止并改用隔离方案 |
| `05c-full-regression-c2-isolated.log` | 隔离 ATS-105 与 ATS-110/113 mutation 后的并发 2 全量：900s 超时（宿主资源压力），如实记环境阻断 |
| `06-targeted-reruns.log` | 排除项逐文件复跑：ATS-105 四文件 `10/6/3/5` 全绿；ATS-110/113 mutation 各 `10/1`，唯一失败均为 safe-delete 批量阈值（`count=549/371 > threshold=50`），真实缺陷 0 |

## 集成侧修复

1. **视图负控跨行尾确定性**：泳道 B 的负控锚点按 LF 精确匹配，`core.autocrlf=true` 的 `dev` 检出为 CRLF，合并后 3 项假红；在 `tests/ats407-view-mutation.test.mjs` 的临时副本中统一规范化 LF，复跑 `21/21` 绿，见 `docs/evidence/ATS-407/08-view-crlf-recheck.log`。
2. **接线测试传输层稳健性**：Windows 回环偶发 `ECONNRESET`，`tests/w5-integration-routes.test.mjs` 仅对 socket 传输错误做有界重试（从不重试已收到的 HTTP 状态），保留诊断信息与 `serverStderr`。

## 诚实边界

- 真浏览器 ST、Next 静态导出、屏幕阅读器/对比度实测未验证；真实外部模型与凭据未验证；ATS-406 的 junction/UNC 跨机器文件系统语义未逐一验证。
- 全量并发回归与 64 更新器全量共存脚本在本机受宿主内存与 MSYS fork 资源限制而超时/进程失败，未宣称全绿；已以定向回归、原生 Python 双向顺序验证和逐文件复跑补齐分诊，真实缺陷 0。
- 仓库早期非 W5 文件的 `.quality` 历史哈希漂移未批量重算（延续 W4 边界）。
- `tools/update_checksums.py` / `tools/verify_checksums.py` 在宿主页面文件压力下触发 `WinError 1455`（每文件 3 次 git 子进程 × 1734 文件）；改用等价的 4 进程 `git cat-file --batch` + `hash-object --stdin-paths` + `ls-tree -r -z` 重算并独立反验，`CHECKSUMS.sha256` 1734 条与 `HEAD` 树 0 漂移（0 missing / 0 extra / 0 digest mismatch）。
