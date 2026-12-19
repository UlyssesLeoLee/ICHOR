# 54 · ATS-113 可信仓库确认及敏感证据风险提示

- 任务：ATS-113（S1 / v0.1.1 / 安全 / P0 / 3 人日）
- 验收（WBS 原文）：**未经显式确认不执行新仓库；提示脚本执行权限及 Trace 风险**。验证方式 IT,ST。
- 前置：ATS-110（本泳道串行，已交付）；ATS-202 信任闸（`server/discovery/trust.mjs`，发现路径已按信任决定静态/权威）。
- 泳道：H。独占面：`server/index.mjs`、`server/core.mjs`、`server/discovery/trust.mjs`、`apps/studio/app/page.tsx`、`apps/studio/app/globals.css`、`tests/ats113-*`、`tools/ats113-probes/**`、本文件与 `docs/evidence/ATS-113/`。
- 端口纪律：本文与代码注释不出现端口字面量；测试用 `freePort()`。

## 1. 威胁模型与现状

运行一个仓库的测试 = **执行该仓库的代码**（`playwright test` 加载配置并执行测试文件顶层；Node 子进程不是沙箱，ADR-005「仅可信本地项目」、docs/11-SECURITY-RISK.md）。两类敏感面：

| # | 风险 | 现状 |
|---|---|---|
| R1 | **脚本执行权限**：以当前 OS 用户完整权限读写文件/网络/环境变量 | 发现路径已有信任闸（ATS-202：未可信不调用 `--list`）；**运行路径只有 ADR-005 的命题式信任**（「登记了就是用户的项目」），无显式确认步骤 |
| R2 | **Trace 敏感证据**：Trace/截图/日志可能含 Cookie、令牌、个人数据 | 证据本地归档 + 外传闸（ATS-402），但**运行前无风险提示** |

**冻结基线约束（实测核对）**：约 15 个既有测试文件（runner/api/ats112/preflight/execution-model/evidence/env/uid/ats217/ats218/instance-lock/credential-*/android-bridge/ats107/security-api 等）对**未授信**项目直接 `POST /run` 并期望 202——它们编码了 ADR-005 的命题式 API 契约。W3 验收硬规则是「不新增失败」，且这些文件不在本泳道独占面。**因此运行闸不能无差别拒绝所有未确认仓库的裸 API 请求**，否则回归红。

## 2. 方案：两层确认 + 严格模式

### 2.1 产品面（UI）：首次运行前强制显式确认

`page.tsx` 的两个运行入口（`execute(file)`、`runSelection()`，键盘 Ctrl+Enter 经 `runCurrent` → `execute`）在发 run 请求**之前**过 `gateTrust()`：

1. 该项目已有持久化执行确认 → 直接运行；
2. 否则 `GET /api/projects/:id/trust` 取风险词表与确认状态，打开**信任确认对话框**：逐条列出 R1/R2 风险（服务端词表，标题+详情），每条一个勾选框；
3. **全部勾选**后「确认信任并运行」才可点（disabled 直到齐）；点击 → `POST /trust {trust:'trusted', acknowledge:[全部风险id]}` 持久化确认 → 关闭对话框 → 执行挂起的运行动作；
4. **取消 / Escape / 点遮罩** → 只清状态，**不发任何 run 请求**。

**冻结守卫兼容（实测回填）**：冻结测试 `tests/ats211-ui.test.mjs` UI-211-08 逐字断言
`if(dialog||conflict){e.preventDefault();return;}` 与 `if(dialog||conflict)return;`。
trust 模态消费因此写成**独立前置守卫行**（`if(trustPrompt){e.preventDefault();return;}` /
`if(trustPrompt)return;` / submit 分支 `if(trustPrompt){e.preventDefault();return;}`），
不改写冻结字面量；`onWorkbenchKey` 依赖数组追加 `trustPrompt,cancelTrust` 保证状态变化时重绑定
（冻结断言只查 `[dialog,conflict,review,` 前缀，兼容）。首轮回归曾以合并守卫
`if(dialog||conflict||trustPrompt)` 破坏该冻结断言（UI-211-08 红），已按上述拆分修复并复绿。

### 2.2 服务面：持久化确认记录 + 结构化拒绝

`server/discovery/trust.mjs` 追加（纯函数，UT 覆盖）：

- `EXECUTION_RISKS`：两条风险词表 `{id:'script-execution'|'trace-evidence', title, detail}`（R1/R2 文案）；
- `executionConfirmationOf(state,project)` / `isExecutionConfirmed`：读 `state.executionConfirmations[uid]`（`{acknowledged:[ids], at}`）；
- `withExecutionConfirmation(state,project,{acknowledged,at})`：**必须恰好覆盖全部风险 id**（缺项/未知 id/非数组 → `TrustConfirmationError('INVALID_TRUST_ACKNOWLEDGEMENT',{missing,unknown})`）；
- `withoutExecutionConfirmation(state,project)`：撤销信任时清除确认（同意不可在撤销后残留）；
- `assertRunAllowed(state,project,{strict})`：拒绝规则——
  - 信任记录**显式为 untrusted**（被撤销/被标记）→ 一律拒绝（任何模式）；
  - `strict` 且无执行确认 → 拒绝；
  - 其余放行。拒绝抛 `TrustConfirmationError('TRUST_CONFIRMATION_REQUIRED',{risks,trust})`。

`server/index.mjs`：

- `POST /run`（含 selection 批量路径，同一入口）在参数校验后、任何发现/执行前过闸；拒绝 → **403 `{error:'TRUST_CONFIRMATION_REQUIRED', risks, trust}`**（契约级字段，无本机路径）；
- `POST /trust`：`acknowledge` 可选；`trust:'trusted'` + 完整 acknowledge → 同时写执行确认；部分/非法 acknowledge → 400 `INVALID_TRUST_ACKNOWLEDGEMENT` 且**整个请求原子拒绝**（信任状态也不变）；`trust:'untrusted'` → 清除执行确认；
- `GET /trust`：additive 返回 `confirmation` 与 `risks`（既有字段不动，discovery-api 冻结断言保持绿）；
- **严格模式**：`ATS_TRUST_CONFIRM=strict` 时裸 API 也强制确认（部署可选）。

### 2.3 兼容性决策（诚实记录）

默认（legacy）模式下，**从未授信**（NOT_VOUCHED）项目的裸 `POST /run` 保留 ADR-005 命题式契约（202）——这是冻结基线要求的兼容行为；产品流程（UI）对首次运行**总是**强制显式确认，被撤销/显式 untrusted 的仓库在**任何模式**下运行都被 403 拒绝。需要 API 级强制的部署开 `ATS_TRUST_CONFIRM=strict`。该边界写入证据 README 与 WBS T 列，不冒充「裸 API 默认拒绝一切未确认仓库」。

## 3. 接口契约

| 面 | 契约 |
|---|---|
| `GET /api/projects/:id/trust` | 200 `{trust:{trust,reason,at}, confirmation:{acknowledged,at}|null, risks:[{id,title,detail}], project}` |
| `POST /api/projects/:id/trust` | `{trust:'trusted'|'untrusted', reason?, acknowledge?:[ids]}`；非法 trust → 400 `INVALID_TRUST_VALUE`；非法/不完整 acknowledge → 400 `INVALID_TRUST_ACKNOWLEDGEMENT`（原子拒绝）；trusted+完整 acknowledge → 写确认；untrusted → 清确认 |
| `POST /api/projects/:id/run` | 显式 untrusted → 403 `TRUST_CONFIRMATION_REQUIRED` `{risks,trust}`；strict 且未确认 → 同；legacy 未授信 → 202（ADR-005 兼容） |
| 确认记录 | `state.executionConfirmations[projectUid]={acknowledged:[全部风险id],at}`，随 state.json 原子落盘、重启存活 |
| UI | 确认对话框：风险逐条勾选、全勾才可确认、取消/Escape 零 run 请求、确认先 POST /trust 再运行 |

## 4. 测试矩阵（IT + 组件逻辑；ST 浏览器如实记阻断）

| 编号 | 层 | 断言 | 文件 |
|---|---|---|---|
| UT-113-01..08 | UT | 确认记录往返；acknowledge 完整性（缺项/未知/非数组拒绝）；撤销清除；`assertRunAllowed` 真值表（legacy/strict × 未授信/已确认/显式 untrusted） | `tests/ats113-trust.test.mjs` |
| IT-113-01 | IT | GET trust：未授信 + risks 词表（两条 id）+ confirmation null | `tests/ats113-bridge-it.test.mjs` |
| IT-113-02 | IT | **strict**：未确认 run → 403 结构化码 + risks + trust，无 run 记录、无路径泄漏 | 同上 |
| IT-113-03 | IT | trusted 无 acknowledge → confirmation 仍 null，strict run 仍 403 | 同上 |
| IT-113-04 | IT | 部分 acknowledge → 400 `INVALID_TRUST_ACKNOWLEDGEMENT`，信任状态原子不变 | 同上 |
| IT-113-05 | IT | 完整 acknowledge → 确认落盘；strict run → 202 | 同上 |
| IT-113-06 | IT | 撤销 → 确认清除；**legacy** run 也 403 | 同上 |
| IT-113-07 | IT | 重启后确认存活；strict run 仍 202 | 同上 |
| IT-113-08 | IT | **legacy 兼容守卫**：未授信裸 run → 202（冻结基线契约） | 同上 |
| UI-113-01..08 | 组件逻辑 | 对话框结构/风险文案来自服务端词表/全勾才可确认/取消零 run/确认先 POST trust 再运行/Escape 取消/两个运行入口都过闸/既有挂载不动 | `tests/ats113-ui.test.mjs` |
| ST-113 | ST | 真实浏览器渲染/键盘/焦点 | **未验证（环境阻断）**：本树无 Playwright 模块/CLI（探针如实记录）；可测部分由 IT + 组件逻辑覆盖 |

IT 纪律：真实 Bridge（freePort + ATS_DATA_DIR 隔离 + ATS_PORT，20s 窗口），legacy 与 strict 各起一个实例；finally 杀进程清理；run 终止等待后再发下一个（PROJECT_ALREADY_RUNNING 闸）。

## 5. 变异负控计划（副本注入）

| 变异 | 注入 | 必须变红 |
|---|---|---|
| M1 | 删除 run 闸（assertRunAllowed 调用移除） | IT-113-02（strict 未确认得 202） |
| M2 | withExecutionConfirmation 不做完整性校验 | UT（部分 acknowledge 被接受） |
| M3 | assertRunAllowed 忽略显式 untrusted | UT/IT（撤销后 run 放行） |
| M4 | UI 确认按钮去掉 disabled 条件 | UI-113（未全勾可确认） |
| M5 | UI 确认流程跳过 POST /trust 直接运行 | UI-113（确认未持久化即运行） |

副本在 `.ats110-scratch/`（泳道共用 scratch，收工清理）；CRLF 归一化后按锚点注入；红/绿两份日志。

**拷贝范围（实测回填）**：M1 的真实 Bridge 副本必须同时拷 `server/` 与 `apps/studio/public/`——
`server/ai/triage.mjs` 在模块加载期 import UI 树的 `quality.mjs`，只拷 server 的副本启动即
`ERR_MODULE_NOT_FOUND`（首轮 M1 因此假失败「strict Bridge must boot」，对照真树恒绿；
已修 `copyServer` 并复跑，非产品缺陷）。

## 6. 诚实边界

1. **浏览器 ST 未验证（环境阻断）**：无 Playwright 模块/CLI，真实渲染/键盘/焦点未测；组件逻辑测试只断言结构与接线，不冒充浏览器实测。
2. legacy 模式裸 API 对未授信仓库保留命题式契约（§2.3）；「未经显式确认不执行新仓库」在**产品流程（UI）**与 **strict 模式**下成立，默认裸 API 不强制——如实写入 WBS。
3. 确认记录按项目 UID 持久化；仓库内容变化不会使确认失效（确认的是「信任这个仓库」，不是某次内容快照）——与 ATS-202 信任语义一致。
4. 风险文案是告知，不是沙箱：平台不声称容器级安全（ADR-005 延续）。

## 7. 状态纪律

IT 与组件逻辑全实测通过，但验收方式含 **ST** 且浏览器 ST 环境阻断 → 更新器置 **「待审核」100%**，T 列注明未验证项与复现步骤（装 Playwright 后跑 `tools/ats113-probes/st-browser.mjs`）。不冒充通过。