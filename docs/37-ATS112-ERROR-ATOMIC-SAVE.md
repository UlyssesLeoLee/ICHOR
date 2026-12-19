# ATS-112 错误归类、路径脱敏与源码原子保存

- 任务：ATS-112（S1 / P0，4 人日）
- 依赖：ATS-106（已实质完成）
- 基线：`docs/16-BASELINE-ADR.md` §3.2 四项实测缺陷；`docs/04-DETAILED-DESIGN.md` §7 错误码表
- 状态：`DESIGNED` → 本轮实现

## 1. 缺陷与根因

| 场景 | 修复前 | 修复后 |
|---|---|---|
| 目标不是目录 | `NOT_A_DIRECTORY` → HTTP 500 | `NOT_A_DIRECTORY` → HTTP 400 |
| 停止非活动 Run | `RUN_NOT_ACTIVE` → HTTP 500 | `RUN_NOT_ACTIVE` → HTTP 400 |
| 登记不存在的路径 | 500 + `ENOENT: ... lstat 'D:\…'` | `PROJECT_PATH_NOT_FOUND` → 400，响应无路径 |
| 下载不存在的附件 | 500 + 泄漏 `ATS_DATA_DIR` | `ARTIFACT_NOT_FOUND` → 404，响应无路径 |

根因有两处：

1. `server/index.mjs` 的统一 `catch` 用消息正则猜状态码，未命中即 500；随后把 `e.message` 原样回显，于是把宿主绝对路径送给了客户端。
2. `server/core.mjs::writeSource` 先校验 `baseHash`，再用 `fs.writeFileSync` 直接覆盖目标文件；校验与写入之间若被外部写入，或写入过程中进程退出，都会留下不一致内容。

## 2. 错误码契约

`server/index.mjs` 在 `AGENT_*` / `PLUGIN_*` / `CREDENTIAL_*` / `EGRESS_*` / `AI_*` / `TRIAGE_*` 各作用域映射之后、通用映射之前，加入**仅这四个码**的显式映射：

| 错误码 | 来源 | HTTP | 响应体 |
|---|---|---|---|
| `PROJECT_PATH_NOT_FOUND` | `validateProjectPath()` 的 `realpathSync` 抛 `ENOENT`/`ENOTDIR` | 400 | `{"error":"PROJECT_PATH_NOT_FOUND"}` |
| `NOT_A_DIRECTORY` | `validateProjectPath()` 目标不是目录 | 400 | `{"error":"NOT_A_DIRECTORY"}` |
| `RUN_NOT_ACTIVE` | `cancelRun()` 停止终态 Run | 400 | `{"error":"RUN_NOT_ACTIVE"}` |
| `ARTIFACT_NOT_FOUND` | `artifactPath()` 的 `realpathSync` 抛 `ENOENT`/`ENOTDIR` | 404 | `{"error":"ARTIFACT_NOT_FOUND"}` |

**作用域纪律**：其它错误继续沿用原来的消息正则与状态码；`AGENT_*` 等既有作用域的行为逐字不变。这是 ATS-401/402/403/410/512 已冻结的边界，不因本任务改变。

**通用脱敏**：对最终回显的消息做一次绝对路径替换，Windows 盘符路径与 POSIX 绝对路径都替换为 `<path>`。脱敏只改路径片段，保留错误码前缀（例如 `ENOENT: ... lstat <path>`），使调用方仍可按前缀分支。

## 3. 原子保存

`writeSource(project, relative, content, baseHash)` 的提交点改为 `rename`：

1. 校验 `baseHash` 与当前文件一致（第一次检查）；
2. 内容未变直接返回 `changed:false`，不做写操作；
3. 在目标同目录创建唯一临时文件（`.<basename>.<pid>.<uuid>.tmp`，`wx` 独占创建）；
4. 写入内容并 `fsyncSync`，关闭 fd；
5. **提交前复检**目标文件哈希仍等于 `baseHash` —— 这一步捕捉第一次检查之后、rename 之前的外部写入；
6. `fs.renameSync(tmp, target)` 作为唯一提交点；
7. `finally` 清理临时文件与 fd，任何失败都不留下半写目标。

乐观锁语义不变：哈希不一致一律 `STALE_EDIT_CONFLICT`（HTTP 409），成功时返回 `{file, hash, changed}`。

## 4. 测试与负控

| 用例 | 断言 |
|---|---|
| UT-CORE-112-01 | 不存在的登记路径抛 `PROJECT_PATH_NOT_FOUND`，消息不含路径 |
| UT-CORE-112-02 | 文件而非目录抛 `NOT_A_DIRECTORY` |
| UT-CORE-112-03 | 正常保存后内容/哈希正确，无 `.tmp` 残留 |
| UT-CORE-112-04 | 错误 `baseHash` 抛 `STALE_EDIT_CONFLICT` 且原字节不变 |
| UT-CORE-112-05（负控） | 在提交前复检时注入外部写入，必须抛 `STALE_EDIT_CONFLICT`，外部内容不被覆盖 |
| IT-API-112-01..04 | 四条 HTTP 场景的状态码与响应体；`JSON.stringify(body)` 不含数据目录或临时目录绝对路径 |
| 变异负控 | 把 `writeSource` 的复检分支删掉后，UT-CORE-112-05 必须变红；说明该检查真的在守提交点 |

## 5. 证据与边界

- 证据入口：`tools/ats112-probes/collect-evidence.sh`，每份日志头部写明 commit / 命令 / 平台。
- 采集顺序：UT → IT → 变异负控 → ATS-301 门禁 → WBS 同步 → 校验和。
- 已知边界：本任务不修 B-03（`cancelling` 恢复缺失），不引入多实例 state 写锁；`RUN_NOT_ACTIVE` 仍会在非活动 Run 上出现，本任务只保证它被正确归类为 400。
