# 46 · ATS-211 编辑保存冲突的恢复 UI（设计）

状态：DESIGNED → 本文档随实现落地。
上游：ATS-112（`writeSource` 原子提交 + 提交点复检哈希，冲突抛 `STALE_EDIT_CONFLICT`）、
ATS-210（`POST /source/review` 只读 diff + 一次性 120s confirmToken；`PUT /source` 无 token 一律
`REVIEW_REQUIRED`=400；前端两步审查对话框）。
验收（WBS）：**外部变更后不丢用户草稿；提供比对/重载。** 验证方式 IT/ST。

## 1. 问题

编辑器打开文件后，外部（Git pull、另一个编辑器、脚本）改写了同一文件。此时：

* 用户草稿只存在于 React state（`draft`），刷新/重开即丢；
* 保存会撞 `STALE_EDIT_CONFLICT`（409），但响应只有一个错误码：用户不知道服务端现在
  是什么、无法比对，也没有「重载」的显式出口；
* 若前端在冲突时静默用服务端内容覆盖 `draft`，用户草稿被无声丢弃——这是本任务的
  头号负控。

## 2. 服务端契约（server/index.mjs、server/core.mjs）

### 2.1 冲突响应携带可恢复信息（沿用 ATS-112 脱敏）

`core.mjs` 新增纯构造器：

```js
export function staleEditConflict(project, relative) // -> Error
// e.code='STALE_EDIT_CONFLICT'; e.file=relative（项目内相对路径）;
// e.serverHash=sha(当前磁盘内容)（readSource 复算）
```

`writeSource` 本体**逐字不动**（ATS-112 的提交点复检行是 ats112-mutation 的变异锚点）。
两处冲突出口改为抛富化错误：

* `POST /source/review`：`current.hash!==baseHash` 时抛 `staleEditConflict(project,file)`；
* `PUT /source`：`writeSource` 抛 `STALE_EDIT_CONFLICT` 时在路由内捕获并改抛
  `staleEditConflict(project,b.file)`（token 已按 ATS-210 语义先行消费，不复用）。

错误归类处新增**仅限该码**的映射（不动 ATS-112/210 已冻结的其它映射）：

```
409 { error:'STALE_EDIT_CONFLICT', file:<相对路径>, serverHash:<sha256 hex> }
```

`file` 是项目内相对路径、`serverHash` 是摘要——响应不含任何宿主绝对路径（脱敏沿用）。

### 2.2 「获取当前服务端内容用于比对」的只读能力

复用既有 `GET /api/projects/:id/source?file=`（返回 `{file,content,hash}`，只读）。
不新增重复端点：冲突响应中的 `serverHash` 与 GET 返回的 `hash` 必须一致，客户端以此
确认拿到的是冲突时刻的服务端内容。

### 2.3 恢复路径不绕过 ATS-210 review 闸

恢复保存 = **以服务端当前 hash 为新 baseHash 重新走两步**：

```
GET source → {content, hash:H2}
POST source/review {file, content:草稿, baseHash:H2} → {diff, token}
PUT source {file, content:草稿, baseHash:H2, confirmToken:token} → 200
```

`PUT` 的 token 校验逐字不动：无 token / 内容不符 / 重放一律 `REVIEW_REQUIRED`。
「重载服务端」是纯客户端动作（GET 已拿到内容），不发任何写请求。

## 3. 前端（apps/studio/app/page.tsx、globals.css）

### 3.1 草稿本地持久化（localStorage，按 project+file 键）

纯函数助手块（`ATS-211-DRAFT-HELPERS-BEGIN/END` 标记，UT 逐字提取执行）：

* 键：`ats211.draft.<encodeURIComponent(projectId)>::<encodeURIComponent(file)>`；
  备份键同形，前缀 `ats211.backup.`；
* 记录：`{content, baseHash, savedAt}`；读取时校验形状，坏 JSON/坏形状 → null（不崩）；
* `persistDraft/readDraft/clearDraft`、`backupDraft/readBackup/clearBackup`、
  `restoredDraft(serverContent,serverHash,persisted)`（持久化草稿≠服务端内容 → 恢复草稿，
  否则用服务端内容）；storage 抛错（配额/隐私模式）一律吞掉，编辑器不受影响。

接线：

* `useEffect([active,selected,source,draft])`：草稿≠服务端内容 → `persistDraft`；
  相等 → `clearDraft`（保存成功/重载后自动清）；
* `openFile`：GET source 后 `readDraft`+`restoredDraft`，恢复了草稿要**明说**（toast）。
  刷新/重开后草稿由此恢复——外部变更不丢草稿。

### 3.2 冲突恢复对话框（三态可区分）

`save()`/`confirmSave()` 捕获 `STALE_EDIT_CONFLICT` → `enterConflict(file)`：
GET source 取服务端当前内容与 hash，进入冲突对话框（`data-region="conflict-overlay"`）。
**enterConflict 不改动 draft**——静默覆盖是负控 M2a。

三个视图（`conflictView: 'choose'|'compare'|'reload'`）：

1. **choose**：三个显式按钮——「保留草稿并比对」/「重载服务端…」/「取消」，
   并声明草稿已本地保存；
2. **compare**：`POST source/review`（baseHash=服务端当前 hash）拿**服务端算的**
   unifiedDiff（草稿 vs 服务端当前内容）展示；「审查通过，写入草稿」复用
   `confirmSave()`（同一个 PUT、同一个 token 闸）；「返回」回 choose。
   冲突对话框打开期间抑制独立 review 弹层，避免双模态叠加；
3. **reload**：显式二次确认视图（警告文案 + 「确认重载（丢弃草稿）」/「返回」）。
   `confirmReloadServer()` 顺序承重：**先 `backupDraft`**（草稿留备份可撤销）→
   再 `setSource/setDraft(服务端内容)` → `clearDraft`。撤销按钮
   （`data-region="reload-undo"`，编辑器面板内）从备份恢复草稿并清备份。

「取消”=关闭对话框，草稿原样保留（已在 localStorage）。

### 3.3 键盘与焦点

* Escape 优先级（innermost wins）：**conflict > review > dialog > load > run**。
  conflict 的任意视图按 Escape 都走 `cancelConflict()`（安全取消，不写入）；
  **Escape 永不触发重载确认**——丢弃草稿必须点显式确认按钮；
* Enter（submit 命令）在 conflict 打开时被消费（`e.preventDefault()`），不会绕过
  对话框再发一次保存；Ctrl+P / Ctrl+Enter 同样被模态消费；
* 冲突对话框有独立焦点陷阱（capture 阶段 Tab 回绕，仿 ATS-111 dialog 陷阱），
  choose 视图初始焦点在「取消」（非破坏性默认），reload 视图初始焦点在「返回」；
  可见状态与焦点所在视图一致（同一 state 渲染）。

### 3.4 样式

globals.css 追加独立规则块（不动压缩基线行）：`.conflict-modal`、`.conflict-choices`、
`.conflict-warning`（警示色+文案，不只靠颜色）、复用 `.review-diff`。

## 4. 测试与负控（tests/ats211-*）

| 文件 | 层 | 内容 |
| --- | --- | --- |
| `ats211-draft.test.mjs` | UT | 提取 page.tsx 助手块执行：键隔离/往返/坏数据/恢复判定/备份撤销/配额容错 |
| `ats211-core.test.mjs` | UT | `writeSource` 冲突不落地、`staleEditConflict` 形状与脱敏、diff 双向可见 |
| `ats211-bridge-it.test.mjs` | IT | 真实 Bridge（freePort()+ATS_DATA_DIR+ATS_PORT）：外部改文件→409 富化→GET 比对→review→无 token 拒绝→带 token 恢复写入→token 消费 |
| `ats211-ui.test.mjs` | 静态 | page.tsx/globals.css 结构断言（仿 ats210 风格）：持久化接线、三态按钮、备份先于丢弃、Escape/Enter 优先级、唯一 PUT 且带 token、焦点陷阱 |
| `ats211-st.test.mjs` | ST | 真实 Bridge 上按 UI 的确切调用序列走完整用户旅程（含用 page.tsx 真实助手函数做草稿持久化/恢复/备份撤销） |
| `ats211-mutation.test.mjs` | 负控 | M1 去掉草稿持久化→红；M2a 冲突静默覆盖→红；M2b 重载不留备份→红；M3a 服务端拆 review 闸（副本树真实 Bridge）→无 token 写入成功证明 IT 有判别力；M3b 前端绕闸直写→红 |

回归：`node --test tests/ats210-*.test.mjs tests/ats112-*.test.mjs`（只定向，不全量）。

## 5. 边界（如实记录）

* 本机仓库无 node_modules、缺 next CLI：`next build` 与真实浏览器内的 UI 渲染/焦点
  实测**未验证**；前端以纯函数 UT + 结构断言 + 真实 Bridge 全链 ST 验证。证据 README
  与 WBS T 列注记未验证项与复现步骤。
* 草稿持久化是 localStorage（同机同浏览器_profile 内有效），不做跨设备同步；
  备份保留最近一次重载前草稿（单槽），不做多版本历史。
* 端口一律 `freePort()`/`ATS_PORT`，文档与代码不写端口字面量（写「默认端口（ATS_PORT）」）。
* 证据不含校验和日志（CHECKSUMS 由集成者统一重算）；不写真实 docs/WBS.xlsx，
  更新器只在 `--xlsx` 副本自验。