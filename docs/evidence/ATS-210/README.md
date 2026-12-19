# ATS-210 证据目录 ｜ 内置 Git Diff 审查与禁止静默提交

> 采集脚本：`bash tools/ats210-probes/collect-evidence.sh`
> 采集环境：Windows 11 / Node 22.23.4 / win32 x64
> 每份日志头部写明 commit，日志里的数字只对那一棵树成立。

## 结果

| 测什么 | 命令 | 结果 |
|---|---|---|
| 统一 diff 的 UT | `node --test tests/ats210-diff.test.mjs` | **7 / 7 通过** |
| 真实 Bridge 的审查闸 IT | `node --test tests/ats210-api.test.mjs` | **8 / 8 通过** |
| 静态守护（交付树） | `node tools/ats210-probes/no-auto-commit.mjs` | **0 缺陷** |
| 静态守护负控（注入 git commit） | 同上 `--inject server/index.mjs` | **1 缺陷被抓出，负控通过** |
| ATS-301 门禁 | `bash tools/ats301-probes/check-ats301-gate.sh` | 三项 OK |
| WBS 更新器共存 | `bash tools/ats501-probes/check-wbs-updaters.sh` | **41 个 updater 共存、幂等、不降级已完成行** |
| 校验和 | `python tools/verify_checksums.py` | 以日志为准（见 `00-checksums.log`） |

## 交付的三个要点

### 1. diff 是服务端只读生成的，不是前端重算

`POST /api/projects/:id/source/review` 用 `readSource()` 取当前已保存内容（与 `baseHash` 绑定），调用纯函数 `unifiedDiff()` 生成 unified diff，并签发一次性 token。该接口不写仓库、不执行任何 git 命令。前端审查对话框展示的就是这份 diff，所以它和 token 授权写入的内容是同一份。

### 2. 没有 token 就不写入——服务端强制

`PUT /api/projects/:id/source` 不再直接落盘。它要求 `confirmToken`，并校验令牌绑定的项目、文件、内容摘要与 baseHash 全部一致；缺失/不符/重放一律 `REVIEW_REQUIRED`(400)，文件字节不变。令牌在写入前消费，即便写入因陈旧冲突失败也不留可复用令牌。实测覆盖：无 token、内容篡改、令牌重放、陈旧 baseHash 四种拒绝路径。

### 3. 服务端不存在 git 写命令

`server/` 全树只跑 `git log` / `git diff` 这类只读历史读取（traceability builder 的 `execFileSync('git',['log',…])`）。静态守护按**调用形态**匹配 `spawn/exec('git', [写子命令])`，跳过散文注释，因此既不会误报"not a git checkout"这类名词短语，也不会放过 `git commit`。负控把一条 `spawn('git',['commit',…])` 注入临时副本，守护必须报 DEFECT——它做到了。

## 附带修复：WBS 工作簿的 updater 格式回归

同步 ATS-210 时发现 `docs/WBS.xlsx` 的底层 XML 已在上一轮被表格编辑器重写为
默认命名空间 + sharedStrings 形式，而全部 `tools/update_wbs_*.py` 依赖
`<x:row>` + 内联字符串（`<x:v>ATS-210</x:v>`）。结果是 **38 个 updater 全部
找不到行、ATS-501 共存检查变红**，但 ATS-301 门禁不覆盖这一项，所以此前未被发现。

修复方式：从基线 `750680d` 取回原始格式的工作簿，新增
`tools/update_wbs_ats112.py`（重放上一轮 ATS-112 的状态变更，它原本是绕过
updater 直接改的）与 `tools/update_wbs_ats210.py`，用这两个脚本在原始格式上
重放两处变更。逐单元格对比确认只重放了 7 个合法差异（ATS-112 的 N/O/P/T 与
总览 B8/B9/B10），没有丢其它数据。修复后 41 个 updater（含新增两个）共存
检查全绿，工作簿格式恢复为 updater 可识别的形式。

## 已知边界

- 本任务实现的是「写入工作区前的人工确认」，不是「Git 提交审批」。提案落地（diff 应用 / expected 更新 / Git 提交）仍属后续任务；模型输出仍不写仓库。
- 前端静态导出构建（`npm --prefix apps/studio run build`）在本次采集环境不可用：`next` 命令未安装（与 ATS-301 门禁里 Playwright CLI 缺失同类，属环境依赖）。TypeScript 改动（`page.tsx` 的 `review` 状态与两步保存）未经 `tsc` 类型检查，如实记为**未验证**，不宣称通过。
- 全量 `npm test` 的 8 项失败为改动前既有问题（ATS-203 ST 场景、ATS-308 变异锚点、AI provider 超时），已在改动前提交 `c654fab` 上复现，非本次引入。

## 每一步是什么，怎么复跑

| 文件 | 内容 | 复跑命令 |
|---|---|---|
| `01-node-test-ats210-diff.log` | diff 纯函数 UT（7 例）：增删、上下文 hunk、行尾保留、远距分块、体积上限、类型校验 | `node --test tests/ats210-diff.test.mjs` |
| `02-node-test-ats210-api.log` | 真实 Bridge IT（8 例）：review 不写盘、无 token 拒绝、有效 token 写入、内容绑定、一次性、陈旧 409、路径脱敏 | `node --test tests/ats210-api.test.mjs` |
| `03-no-auto-commit-positive.log` | 交付树静态守护：0 缺陷 | `node tools/ats210-probes/no-auto-commit.mjs` |
| `04-no-auto-commit-negative.log` | 负控：注入的 git commit 被抓出 | `node tools/ats210-probes/no-auto-commit.mjs --inject server/index.mjs` |
| `05-ats301-gate.log` | ATS-301 三项门禁 | `bash tools/ats301-probes/check-ats301-gate.sh` |
| `00-checksums.log` | 校验和清单（最先生成，WBS 更新器读取其中的条目数） | `python tools/verify_checksums.py` |
| `06-wbs-updater-coexistence.log` | 41 个 WBS updater 共存/幂等/不降级 | `bash tools/ats501-probes/check-wbs-updaters.sh` |
