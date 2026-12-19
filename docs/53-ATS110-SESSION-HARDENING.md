# 53 · ATS-110 本地会话加固：Token / Origin / 随机端口 / 启动握手收敛

- 任务：ATS-110（S1 / v0.1.1 / 安全 / P0 / 4 人日）
- 验收（WBS 原文）：**跨域与非法 Host 拒绝；重启 token 失效；端口冲突安全回退**。验证方式 UT,IT。
- 前置：ATS-105（Sidecar 生命周期，已交付：`listenWithDiagnostics` / `acquireLockWithDiagnostics` / `installParentDeathWatch`）。
- 泳道：H（`agent/w3/session-trust`）。独占面：`server/index.mjs`、`server/core.mjs`、`apps/studio/app/page.tsx`、`apps/studio/app/globals.css`、`tests/ats110-*`、`tools/ats110-probes/**`、本文件与 `docs/evidence/ATS-110/`。
- 端口纪律：本文与代码注释不出现端口字面量，一律写「默认端口（ATS_PORT）」；测试用 `freePort()` 动态取端口。

## 1. 威胁模型

Bridge 是**仅回环**的本地 HTTP 服务（ADR-005）。攻击者模型：

| # | 攻击者 | 路径 | 既有防线 | 本任务收敛点 |
|---|---|---|---|---|
| T1 | 恶意网页（浏览器内） | 跨源 fetch / DNS rebinding 打回环 API | Origin allowlist + Host 白名单（含端口）+ 进程级随机 token | 保持并实测；**回退端口后 Host/Origin/CSP 必须跟随实际端口**，否则防线与可用性一起失效 |
| T2 | 本机其它进程 | 直接读端口、调 API | 单实例锁 + token（`/api/session` 仅 Origin 闸后发放） | token 不持久化、重启即失效（保持）；握手文件**只写端口/pid/时间，不写 token** |
| T3 | 残留占用者 / 端口冲突 | 默认端口被占 → Bridge 起不来 | ATS-105 结构化诊断后 exit 1 | **安全回退到 OS 分配的随机端口 + 启动握手**让 UI/壳发现实际端口 |
| T4 | 重启后的旧会话 | 旧 token 重放 | token 进程级随机 | 保持并实测（重启后旧 token 401） |

不在范围：TLS、远程暴露、多用户（W3 非目标延续）；token 的发放面本身（`/api/session` 无 token 闸，靠 Origin/Host 闸）不改。

## 2. 现状实测（设计前探针）

探针：`tools/ats110-probes/baseline.mjs`；日志：`docs/evidence/ATS-110/01-baseline.log`（commit 锚点见日志头）。实测事实：

1. **B1** `/api/session` token 为 48 位 hex（`crypto.randomBytes(24)`，`server/index.mjs` 的 `TOKEN`）；重启后 token 变化，旧 token 401 `INVALID_SESSION`。✅ 已满足，保持。
2. **B2** 非法 Host（`evil.example`、错误端口）→ 403 `INVALID_HOST`；外来 Origin → 403 `ORIGIN_NOT_ALLOWED`。✅ 已满足，保持。
   **测量陷阱（如实记录）**：`fetch()`/undici 从 URL 派生 Host 并丢弃调用方的 Host 覆盖头——第一版探针经 fetch 测得 200 是**测量假象**；改用原始 `http.request` 后测得 403。本任务所有 Host 断言一律走原始客户端。
3. **B3** 白名单 Origin（Next dev / Tauri）得到 `Access-Control-Allow-Origin` 回显。✅ 保持。
4. **B4** 无 token / 错 token → 401 `INVALID_SESSION`。✅ 保持。
5. **B5/B6** 静态文件 CSP `connect-src` **硬编码默认端口（ATS_PORT）**；非默认 `ATS_PORT` 启动成功，但 CSP 仍指向默认端口——ADR §3.1 硬约束 2「ATS_PORT 非默认时 UI 不可用」的 CSP 半边。`'self'` 在场，故 **Bridge 自 serve 的同源 UI 实际可用**；不可用的是跨源上下文（dev server / Tauri 壳）与 CSP 的显式端口项。
6. **B7** 端口被占 → exit 1 + ATS-105 结构化诊断（`端口 … 已被占用（EADDRINUSE）`）。这是 ATS-105 的交付行为，`tests/ats105-bridge-it.test.mjs` IT-105-01 **冻结了它**（显式 `ATS_PORT` 被占 → exit 1 + stderr EADDRINUSE）。

## 3. 方案

### 3.1 端口冲突安全回退（策略函数，纯函数可 UT）

`server/core.mjs` 新增 `portFallbackPolicy(env)`：

| `ATS_PORT_FALLBACK` | `ATS_PORT` | 策略 | 理由 |
|---|---|---|---|
| `random` | 任意 | 回退 | 显式要求回退（壳/测试/运维） |
| `off` | 任意 | 不回退 | 显式要求严格（诊断后 exit 1，ATS-105 行为） |
| 未设置 | 已设置 | 不回退 | **显式端口是调用方的契约**：要这个端口，被占就大声失败（IT-105-01 冻结的行为，逐字保留） |
| 未设置 | 未设置 | 回退 | 默认端口只是便利值：被占时回退到 OS 随机端口，靠握手被发现 |

回退动作：`listenWithDiagnostics(server,{port:0})`（OS 分配空闲端口），**不重试固定端口、不抢占占用者**。单实例锁语义不变（同一数据目录的重复启动仍由锁拒绝，与端口无关）。

### 3.2 启动握手（UI/壳发现实际端口）

`server/core.mjs` 新增（原子写、可 UT）：

- `handshakePath()` = `<ATS_DATA_DIR>/bridge-handshake.json`；
- `writeHandshake(record)`：tmp + rename 原子落盘；
- `readHandshake(file)`：形状校验，缺失/损坏返回 `null`（不抛）；
- `removeHandshake(file)`：尽力删除。

握手记录：`{schema:1, pid, port, host, url, startedAt, requestedPort, fallback}`。**不含 token**（T2：token 只经 `/api/session` 的 Origin 闸发放）。`fallback` 为 `{requestedPort, reason:'port-conflict'}` 或 `null`。

发布通道（三条，互为冗余）：
1. **握手文件**（壳/本机工具读；pid + startedAt 供陈旧判定——强杀无退出钩子，文件可能残留，读者须核 pid 存活，与锁的 holder 校验同思路）；
2. **stdout**：保留 ATS-105 的 `AI Test Studio bridge: http://127.0.0.1:<port>/fallback.html` 行（壳的既有解析面），**追加**一行 `ATS_HANDSHAKE <json>`（机器可读）；
3. **HTTP**：`/api/health` 与 `/api/session` 应答**追加** `port` 字段（additive，既有字段不动）。

清理：`process.on('exit')` 尽力删除自己的握手文件；SIGINT/SIGTERM → 正常退出路径。强杀（taskkill /F）不触发钩子 → 残留由读者按 pid 判陈旧（诚实边界，§7）。

### 3.3 实际端口贯穿防线（回退后安全不降级）

`server/index.mjs`：`let LISTEN_PORT=PORT`，绑定成功后置为**实际端口**：

- Host 白名单正则用 `LISTEN_PORT`（回退后非法 Host 仍 403，正确 Host 放行）；
- `ORIGINS` 在绑定后按实际端口重建（同源 origin 跟随；dev/Tauri 白名单项不变）；
- CSP `connect-src 'self' http://127.0.0.1:${LISTEN_PORT} http://localhost:${LISTEN_PORT}` —— **动态 CSP 正面解决 ADR §3.1 硬约束 2 的 CSP 半边**：任何端口（含回退端口）下 Bridge 自 serve 的 UI 的 connect-src 都指向实际端口。

### 3.4 UI 侧

- `page.tsx` 页脚 `LOCAL RUNNER · 127.0.0.1:<默认端口>` 的**端口字面量移除**：改为从 `/api/health` 的 `port` 字段动态显示（取不到时只显示 `127.0.0.1`，不猜端口）。ADR §3.1 运行时硬编码点因此 **8 → 7**（清单变化报集成者，§8）。
- Bridge 自 serve 的 UI：`api.ts` 的 `root()` 对 `http://127.0.0.1:*` / `http://localhost:*` 已返回 `''`（同源），**任何端口天然可用**，无需改 `api.ts`。
- **跨源上下文（dev server / Tauri 壳）**：`api.ts` 仍指向固定默认端口——`apps/studio/lib/api.ts` 不在本泳道独占面，改动以**集成者接线说明**交付（§8.1），不自行改。

### 3.5 保持不变的既有接线（破坏即回归红）

- imports 与 token 闸后 try 块首的 impact/coverage/writeback/generator/diagnosis/budget handler 序列；
- `acquireLockWithDiagnostics(lockPath(),{waitMs:lockWaitMs})` 启动锁；
- `installParentDeathWatch(); listenWithDiagnostics(server,{port:PORT}).then(...).catch(...)` 骨架（回退逻辑挂在 `.catch` 内，成功路径与诊断文案不变）；
- `page.tsx` 的 `<DiagnosisPanel runId={currentRun.id}/>`、`<CoverageMatrix />`、`<GraphView />` 挂载；
- `tests/w3-integration-routes.test.mjs` 12 项全绿；`tests/ats105-bridge-it.test.mjs` IT-105-01（显式端口被占 → exit 1）全绿。

## 4. 接口契约

| 面 | 契约 |
|---|---|
| `GET /api/health` | 200 `{ok,version,mode,node,port}`（`port` 为新增字段） |
| `GET /api/session` | 200 `{token,mode,port}`（`port` 为新增字段；token 仍 48 hex、进程级） |
| Host 闸 | `^(localhost|127\.0\.0\.1):<实际端口>$`（大小写不敏感），否则 403 `INVALID_HOST` |
| Origin 闸 | 白名单外 403 `ORIGIN_NOT_ALLOWED`；白名单内回显 ACAO |
| token 闸 | `/api/*`（除 health/session）缺/错 token → 401 `INVALID_SESSION` |
| 握手文件 | `<ATS_DATA_DIR>/bridge-handshake.json`，`{schema:1,pid,port,host,url,startedAt,requestedPort,fallback}`；原子写；退出尽力删 |
| stdout | 既有行 + `ATS_HANDSHAKE <json>` |
| 回退策略 | `portFallbackPolicy(env)` ∈ `{'random','off'}`（§3.1 表） |
| 静态 CSP | `connect-src 'self' http://127.0.0.1:<实际端口> http://localhost:<实际端口>` |

## 5. 测试矩阵（UT/IT）

| 编号 | 层 | 断言 | 文件 |
|---|---|---|---|
| UT-110-01..04 | UT | `portFallbackPolicy` 四象限真值表 | `tests/ats110-session.test.mjs` |
| UT-110-05..08 | UT | 握手 write/read/remove 往返；损坏/缺失 → null；原子写不留 tmp；形状校验拒坏记录 | 同上 |
| IT-110-01 | IT | 真实 Bridge 启动（freePort + ATS_DATA_DIR 隔离 + ATS_PORT，20s 窗口）；token 48 hex | `tests/ats110-bridge-it.test.mjs` |
| IT-110-02 | IT | 非法 Host / 错误端口 Host → 403 `INVALID_HOST`（**原始 http.request**） | 同上 |
| IT-110-03 | IT | 外来 Origin → 403 `ORIGIN_NOT_ALLOWED`；白名单 Origin → ACAO 回显 | 同上 |
| IT-110-04 | IT | 无/错 token → 401 `INVALID_SESSION` | 同上 |
| IT-110-05 | IT | 重启：token 变化、旧 token 401 | 同上 |
| IT-110-06 | IT | CSP connect-src 含**实际端口**；`/api/health`、`/api/session` 带 port | 同上 |
| IT-110-07 | IT | 握手文件存在、port/pid 正确、不含 token；stdout 有 ATS_HANDSHAKE | 同上 |
| IT-110-08 | IT | **端口冲突回退**：Bridge A 占 portA；Bridge B 以 ATS_PORT=portA + ATS_PORT_FALLBACK=random 启动 → 绑定 ≠ portA 的随机端口，握手 fallback 记录 requestedPort，实际端口上 health/Host/token 全可用 | 同上 |
| IT-110-09 | IT | **默认策略**：不设 ATS_PORT 启动 → 握手端口 = 源码默认端口（空闲时）或回退端口（被占时），两者之一且握手/health 一致 | 同上 |
| IT-110-10 | IT | **ATS-105 契约保留**：显式 ATS_PORT 被占、无 ATS_PORT_FALLBACK → exit 1 + stderr EADDRINUSE | 同上 |
| IT-110-11 | IT | 回退端口上非法 Host 仍 403（安全不降级） | 同上 |

IT 纪律：`freePort()` + `ATS_DATA_DIR` 临时目录（worktree 内 `.ats110-scratch/`）+ finally 杀进程清理；启动等待 20s。

## 6. 变异负控计划（副本上注入，真实树不动）

| 变异 | 注入 | 必须变红的断言 |
|---|---|---|
| M1 | 删除 Host 闸（`checkedRequest` 恒返回 null） | IT-110-02（非法 Host 得 200） |
| M2 | TOKEN 改为固定常量（重启不变） | IT-110-05（重启 token 不变） |
| M3 | 删除回退（catch 一律 exit） | IT-110-08（冲突时进程退出而非回退） |
| M4 | CSP 恢复硬编码默认端口 | IT-110-06（非默认端口下 CSP 不含实际端口） |
| M5 | 不写握手文件 | IT-110-07（握手缺失） |

每个变异：复制 `server/` 到 `.ats110-scratch/` 副本 → CRLF 归一化后按锚点注入 → 起副本 Bridge 跑判别断言 → **必须红** → 记录；同轮未变异对照**必须绿**。红/绿两份日志入证据。

## 7. 诚实边界

1. 强杀（taskkill /F）不触发退出钩子：握手文件可能残留，读者须按 pid 判陈旧（与锁 holder 校验同思路）；不做跨机器 pid 复用防伪。
2. 回退端口是 OS 分配的临时端口：重启后可能变化，发现靠握手而非记忆。
3. 跨源上下文（dev server / Tauri 壳）在回退端口下的 API 指向需 `api.ts` + 壳配合（§8.1 接线说明），本泳道不改 `api.ts`/`src-tauri`；**该场景的端到端可用性未在本任务实测**。
4. 默认端口策略 IT（IT-110-09）依赖本机默认端口空闲与否，两种结果都断言握手一致性，不假设端口空闲。
5. 浏览器 ST 不在本任务验收方式（UT,IT）内。

## 8. 集成者事项

### 8.1 `apps/studio/lib/api.ts` 接线说明（本泳道不改，供集成者实施）

现状 `apps/studio/lib/api.ts:105-116` 的 `root()`：dev server（端口 3000）与 Tauri 协议分支返回固定默认端口（ATS_PORT）基址（字面量见 ADR §3.1 清单第 3–6 项，本文不重复）。回退端口下这两个上下文找不到 Bridge。建议改动：**保留既有各分支的返回值原样**，只在 `root()` 体最前（`if(typeof window==='undefined')...` 之后）插入一个注入分支：

```ts
  // ATS-110: the shell injects the ACTUAL bridge port after reading
  // <ATS_DATA_DIR>/bridge-handshake.json (the fallback port is random).
  const injected=(window as unknown as {__ATS_BRIDGE_PORT__?:number}).__ATS_BRIDGE_PORT__;
  if(injected&&Number.isInteger(injected))return `http://127.0.0.1:${injected}`;
```

插入位置：`apps/studio/lib/api.ts:107`（`const {origin,port,protocol}=window.location;` 一行之前）。其余分支一字不动。

配套（壳侧，`src-tauri` 属集成者/后续任务）：壳读握手文件后向 WebView 注入 `window.__ATS_BRIDGE_PORT__`。Bridge 自 serve 的 UI 无需任何改动（同源 + 动态 CSP）。

### 8.2 ADR §3.1 端口清单变化（供集成者同步，本泳道不碰 ADR/checker）

实现后（commit `e508753`）的精确变化：

- **移除 2 处运行时硬编码**（8 → 6）：
  - 原 `server/index.mjs:1571`（CSP connect-src 字面量）→ 动态模板，现位于 `server/index.mjs:1587`，**不再含字面量**；
  - 原 `apps/studio/app/page.tsx:1349`（页脚文本字面量）→ 动态取自 `/api/health.port`，**不再含字面量**。
- **保留的运行时硬编码（6 处）**：`server/index.mjs:114`（默认值 `process.env.ATS_PORT||默认端口（ATS_PORT）`）；`apps/studio/lib/api.ts:106`、`:109`、`:111`、`:115`（API Base 四分支，未改，见 §8.1）；`apps/studio/public/fallback.html:24`（便携 UI 页脚，未改）。
- **移位**：Host 白名单正则由 `server/index.mjs:1560` 移至 `server/index.mjs:1572`，语义由 `${PORT}` 改为 `${LISTEN_PORT}`（实际端口）——ADR §3.1 第 3 条描述需同步。
- 本任务新增的 `.md`/测试/探针**不含端口字面量**，(c) 类文档计数不受本任务影响；证据 `.log` 不在审计扩展名范围。

### 8.3 MARKERS

`tools/wbs_common.py` MARKERS 追加 `【ATS-110】`（与更新器同 commit）；rebase 冲突保留双方。