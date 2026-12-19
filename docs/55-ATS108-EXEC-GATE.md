# 55 — ATS-108 执行门：取消、子进程树回收与重启恢复（设计先行）

- 任务：ATS-108「取消、超时、子进程树回收与重启 ST」（4 人日，P0，验证 IT,ST，需求 FR-011 / NFR-008）
- 分支：`agent/w3/exec-gate`（基线 dev `22d0e80`）；泳道 I（与 ATS-219 同泳道）
- 验收（WBS 原文）：**停止后无孤儿浏览器；重启恢复 interrupted 且历史无损**。
- 风险列指名两处缺陷：B-01（`cancelRun()` 的 `spawn('taskkill')` error 事件无人监听）与 B-03（启动恢复集合遗漏 `cancelling`），须同批修复与回归；终态操作幂等；重启恢复/幂等回归接入 ATS-102 CI 门禁。
- 文件面约束：`server/index.mjs` 由 H 泳道独占，本泳道**只读实测、不改**；修复以 `server/execution/` 模块导出交付，§5 给集成者精确接线说明。

## 1. 现状实测（设计输入，全部本机实测）

实测环境：node v22.23.4 / win32 / 基线 `22d0e80`。探针在 `tools/ats108-probes/`，日志在 `docs/evidence/ATS-108/`（头带 commit 锚点）。

### 1.1 B-01：真实 Bridge 上复现成功（缺陷仍在）

位置：`server/index.mjs:1556`（`cancelRun()` 内）：

```js
if(process.platform==='win32')spawn('taskkill',['/PID',String(cp.pid),'/T','/F'],{windowsHide:true});
```

该 `spawn` 的返回值被丢弃，`'error'` 事件无人监听。复现方法（`probe-b01-taskkill-enoent.mjs`）：真实 Bridge 以**不含 Windows 系统目录的 PATH** 启动（taskkill 解析为 ENOENT，等价于 taskkill 不可用的机器），跑一个 hold 模式夹具运行（真实 node 三层进程树：engine→child→grandchild），HTTP `POST /api/runs/<id>/stop`。

实测结果（`01-b01-taskkill-enoent-repro.log`）：

```
# /stop answer: [200,{"status":"cancelling"}]
# bridge exit: {"code":1,"signal":null}; health after stop: dead
Error: spawn taskkill ENOENT ... Unhandled 'error' event
RESULT: DEFECT REPRODUCED -- the Bridge crashed on /stop ... orphans: 2
```

即：**整个 Bridge 进程崩溃**，run 永远停在 `cancelling`，child/grandchild 成为孤儿（2 个）。

同类第二处（只读发现，不在本泳道文件面）：`server/adapters/playwright.mjs:322` 的 `stop(handle)` 有一模一样的无监听 `spawn('taskkill')`。接线说明 §5.4 一并给出，由集成者处置。

### 1.2 B-03：当前 dev 已不可复现（先于本任务被修复，如实记录）

WBS 风险列写「当前产品源码下 B-03 已可触发，探针 C1 连跑 3 次 3/3 命中」。**实测现状与该描述不符**：`server/index.mjs:323` 的恢复集合已是 `['queued','running','cancelling']`，且 302–327 行的恢复以事件日志复演为准（日志已有终态则采用、不追加事件）。git 溯源：`509dd12 fix(ATS-208): 修正判定语义、崩溃恢复与事件日志的健壮性` 已把 `cancelling` 纳入恢复并加了日志优先规则；`docs/02-REQUIREMENTS.md` NFR-008 行也注明「B-03 的卡死缺陷已修复」。

C1 探针（`probe-b03-cancelling-recovery.mjs`）在真实 Bridge 上确定性模拟「取消进行到一半 Bridge 死亡」的崩溃窗口：Bridge#1 跑完一条快速运行（历史）+ 起一条 hold 运行 → 强杀 Bridge#1 → 把持久化状态改成崩溃现场（`status='cancelling'`、`run.cancelling` 事件已入 events.jsonl 与 state、eventSeq 已推进）→ Bridge#2 同目录重启。**连跑 3 次：3/3 恢复为 interrupted、replay.agrees=true、已完成运行的 summary/events/artifacts 逐字节无损**（`02-b03-cancelling-recovery-current.log`）；`--status running` 变体同样 3/3（`03-...log`）。

因此本任务对 B-03 的交付是：**把恢复判定形式化为可测模块 + 回归 + 变异负控**（证明回归对「集合遗漏 cancelling」有判别力），而不是重复修一个已修的缺陷。WBS T 列更新时如实写明这一时间线。

### 1.3 停止无孤儿（node 进程树口径）：当前产品 /stop 路径通过

`probe-stop-no-orphans.mjs`：taskkill 可用时，`POST /stop` 后 run=cancelled、三层树全部死亡、replay.agrees=true、Bridge 存活（`04-stop-no-orphans-current.log`）。**真实浏览器孤儿项未验证**（本树无 Playwright CLI/浏览器，环境阻断；背景引用 W2 `docs/evidence/ATS-107/` 的真浏览器记录，不冒充本次实测）。

### 1.4 环境语义（影响孤儿测量口径，必须写明）

本沙箱中**非 detached 子进程随父进程退出而死**（实测：父退出后 `process.kill(pid,0)` 报 ESRCH；detached 子进程存活）。若夹具树不 detach，「孤儿」会被环境语义掩盖。因此 harness 的 child/grandchild 以 `detached:true` 生成：它们不会随 Bridge 死亡，孤儿测量才是真的。B-01 复现中 engine 本体随 Bridge 死亡属环境语义，child/grandchild 两个孤儿是产品缺陷的真实后果。

## 2. 方案

两个新模块（`server/execution/`，复用 ATS-208 统一执行模型的词表与状态机）：

### 2.1 `server/execution/cancel.mjs` — 安全杀进程树 + 停止决策

```js
createTreeKiller({ platform=process.platform, spawnFn=spawn,
                   killFn=(pid,sig)=>process.kill(pid,sig),
                   log=()=>{}, timeoutMs=5000 })
  → killTree(child) → Promise<{ ok, strategy, degraded, reason }>
```

- **Windows**：`spawnFn('taskkill',['/PID',pid,'/T','/F'],{windowsHide:true})`，**同一时刻挂 `error` 与 `close` 监听**（B-01 的根治点）。
  - `error`（ENOENT 等）→ 回退：`child.kill()` 直杀直接子进程，结果 `degraded:true, strategy:'direct-kill', reason:'taskkill-unavailable:<code>'`；**绝不抛、绝不留无监听 error 事件**。
  - `close` 非 0 → 同样回退并记原因；超时（timeoutMs）→ 回退并记 `taskkill-timeout`。
  - 回退也不可用（child.kill 抛 ESRCH）→ 进程已死，`ok:true, strategy:'none'`。
- **POSIX**：先 `killFn(-pid,'SIGTERM')` 杀进程组；ESRCH=已死；EPERM/EINVAL → `child.kill('SIGTERM')` 直杀；等待 child `close`，超时升级 SIGKILL（组优先）。
- 结果对象让调用方把「降级杀树」记入运行日志/警告，而不是静默。
- **回退的诚实边界**：直杀只覆盖直接子进程；taskkill 不可用时孙进程可能残留（结果如实报 degraded）。本沙箱的父子连带语义会掩盖该残留，真实无 taskkill 机器上的孙进程残留风险在 §7 登记。

```js
planStop(run, { hasJob }) →
  { action:'refuse', code:'RUN_NOT_ACTIVE' }   // 终态：拒绝且零副作用（幂等）
  { action:'release', reason }                 // 无 job 且在飞：写 interrupted 并释放
  { action:'cancel' }                          // 有 job 且 queued/running：写 cancelling 后杀树
  { action:'reinforce' }                       // 已 cancelling：不重复写事件，只补杀
  { action:'noop' }                            // 未知状态：不动
```

`refuse` 保持现有 HTTP 契约（`RUN_NOT_ACTIVE` → 400，`ATS112_STATUS` 映射不变，tests/ats112-api 的既有断言不破）。重复 stop 终态 run：状态/事件/落盘零变化。

### 2.2 `server/execution/recovery.mjs` — 启动恢复判定 + 幂等终态

```js
RECOVERY_SET = ['queued','running','cancelling']   // 与 model 的非终态集一致（UT 断言）
planRunRecovery(run, logged) →
  { action:'adopt', status }   // 日志已有终态：采用该终态，不追加任何事件
  { action:'interrupt' }       // 在飞（含 cancelling）：写 run.interrupted 再改状态
  { action:'none' }            // 已终态且与日志一致 / 未知：零副作用
recoverRuns(runs, { writeEvent, now, collectResults, replay=replayEvents, reason })
  → { recovered:[{id,action,status}], problems:[] }
```

规则与现 index.mjs 302–327 行逐条对应（日志优先、终态不追加、interrupted 补 error、缺 summary 时补收结果、收集失败写 reportWarning），并保证**重复调用零副作用**（第二遍全部 none）。`RECOVERY_SET` 显式含 `cancelling`（B-03 的回归锚点）。

## 3. 测试矩阵

| 层 | 文件 | 断言要点 |
|---|---|---|
| UT | `tests/ats108-cancel.test.mjs` | ENOENT error 被监听→回退不崩；close 非 0/超时回退；POSIX 组杀/升级；planStop 五分支；终态 refuse 零副作用 |
| UT | `tests/ats108-recovery.test.mjs` | RECOVERY_SET=model 非终态集（含 cancelling）；日志终态采用不追加；interrupt 先事件后状态；重复恢复零副作用；损坏日志降级 |
| IT | `tests/ats108-tree-it.test.mjs` | 真实 node 三层树（detached）：killTree 后三 pid 全死；真实 ENOENT（不存在的二进制）不崩且降级；只杀直接子进程的变异必留孤儿（负控） |
| IT | `tests/ats108-bridge-it.test.mjs` | 真实 Bridge（freePort+ATS_DATA_DIR 隔离+ATS_PORT，20s 启动窗）：/stop 后 cancelled+无孤儿+replay 一致；强杀重启 running→interrupted 历史无损；cancelling 崩溃现场重启→interrupted；重复 stop/重复重启零副作用 |
| ST | 探针 `probe-stop-no-orphans.mjs` / `probe-b03-*.mjs` / `probe-b01-*.mjs --expect-survive`（接线副本） | 真实 Bridge 全链；浏览器孤儿项记未验证 |
| 负控 | `tests/ats108-mutation.test.mjs` | §6 的 M1–M5，副本注入必须红、恢复必须绿 |

## 4. CI 门禁接入（ATS-102）

`tools/ci_build_gate.mjs` 追加 `execgate` 步骤：`node --test tests/ats108-cancel.test.mjs tests/ats108-recovery.test.mjs tests/ats108-tree-it.test.mjs tests/ats108-bridge-it.test.mjs`（重启恢复/幂等/杀树回归）。该脚本带 **workflow parity 门禁**（`--check-parity` 逐条比对 `.github/workflows/ats-102-build.yml` 的 `run:` 命令），因此**必须同步**在 workflow 的 node-tests job 追加同名同命令步骤，否则 parity 红。workflow 不在任何波次 2 泳道的独占文件面内，本泳道按 parity 机制的最小必要改动一并提交（集成者 rebase 时如有冲突保留双方步骤）。既有步骤一律不动。

## 5. 给集成者的接线说明（index.mjs 由 H 泳道独占，本节是唯一改动依据）

以下锚点基于 dev `22d0e80` 的 `server/index.mjs`（2672 行）。**读源码做锚点匹配必须先 `.replace(/\r\n/g,'\n')` 归一化**（autocrlf=true）。

### 5.1 import（在第 12 行 `import { EVENT_TYPE, ... } from './execution/model.mjs';` 之后追加）

```js
import { createTreeKiller, planStop } from './execution/cancel.mjs';
import { recoverRuns } from './execution/recovery.mjs';
```

### 5.2 启动恢复循环（第 302–327 行整段替换）

原文（归一化后，节选首尾）：

```js
for(const run of store.runs){
 // The status the LOG says the run ended in, if the log says so.
 const logged=replayEvents(run.events??[]);
 if(logged.status!==null&&isTerminalStatus(logged.status)){
  ...
  continue;
 }
 if(['queued','running','cancelling'].includes(run.status)){
  writeEvent(run,EVENT_TYPE.INTERRUPTED,{reason:'Server restarted while run was active'});
  run.status=RUN_STATUS.INTERRUPTED;run.finishedAt=now();run.error='Server restarted while run was active';
 }
}
```

替换为：

```js
// ATS-108: the recovery decision lives in server/execution/recovery.mjs
// (RECOVERY_SET includes cancelling -- B-03; terminal operations idempotent).
const recoveryReport=recoverRuns(store.runs,{writeEvent,now,collectResults:collectRunResults});
for(const problem of recoveryReport.problems)recoveryProblems.push(problem);
```

注意：第 243–272 行的「日志读回与 eventSeq 对账」循环**保留不动**（recoverRuns 消费对账后的 run.events）。`writeEvent`/`collectRunResults` 是函数声明（提升），模块加载期可用，与现状一致。

### 5.3 cancelRun（第 1528–1558 行整函数替换）

原文关键行（1556）：

```js
if(process.platform==='win32')spawn('taskkill',['/PID',String(cp.pid),'/T','/F'],{windowsHide:true});
else {try{cp.kill('SIGTERM');}catch{}}
```

替换后的完整函数：

```js
// ATS-108: the kill is a MODULE with an error listener on every spawn it
// makes (B-01: taskkill ENOENT used to crash the whole Bridge), and the
// stop decision is planStop (terminal runs refuse with zero side effects).
const treeKiller=createTreeKiller({log:(m)=>console.error(m)});
function cancelRun(run){
 const job=jobs.get(run.id);
 const plan=planStop(run,{hasJob:Boolean(job)});
 if(plan.action==='refuse')throw new Error(plan.code);
 if(plan.action==='release'){
  writeEvent(run,EVENT_TYPE.INTERRUPTED,{reason:plan.reason});
  run.status=RUN_STATUS.INTERRUPTED;run.finishedAt=now();run.error=run.error||plan.reason;
  saveState(store);return;
 }
 if(plan.action==='noop')return;
 if(plan.action==='cancel'){
  writeEvent(run,EVENT_TYPE.CANCELLING);
  run.status=RUN_STATUS.CANCELLING;saveState(store);
 }
 // reinforce: already cancelling -- no second event, kill again to be sure.
 treeKiller(job.child).then((result)=>{
  if(result.degraded)console.error(`the engine tree of run ${run.id} was killed degraded (${result.strategy}: ${result.reason})`);
 });
}
```

`RUN_NOT_ACTIVE` 的 400 映射（2643 行 `ATS112_STATUS`）不变。

### 5.4 同类缺陷（adapter，集成者裁量）

`server/adapters/playwright.mjs:322`（`stop(handle)`）同样无监听 `spawn('taskkill')`。建议同批改用 `createTreeKiller`（该文件不在本泳道文件面，未动）。wdio/android adapter 的 stop 走 `child.kill`，无此缺陷。

### 5.5 接线验证

集成者接线后跑：`node --test tests/ats108-*.test.mjs` + `node tools/ats108-probes/probe-b01-taskkill-enoent.mjs --expect-survive`（应 RESULT: FIXED）+ `probe-stop-no-orphans.mjs` + `probe-b03-cancelling-recovery.mjs`。本泳道已在**接线副本**上预验证同一补丁（§6 M5 与证据 `07-wiring-copy-verify.log`）。

## 6. 变异负控计划（临时副本 `.ats108-scratch/`，收工清理）

| # | 注入 | 必须红的断言 |
|---|---|---|
| M1 | recovery.mjs 副本：RECOVERY_SET 去掉 `cancelling` | C1 探针（副本 server）/恢复 UT：cancelling 运行重启后仍 cancelling |
| M2 | cancel.mjs 副本：去掉 taskkill 的 `error` 监听 | ENOENT UT：未处理 error 事件崩溃 |
| M3 | cancel.mjs 副本：planStop 终态分支改为写事件 | 幂等 UT：重复 stop 产生副作用 |
| M4 | recovery.mjs 副本：日志终态时仍追加 interrupted | replay 有效性 UT：终态后追加事件 → violations |
| M5 | index.mjs 副本：按 §5 接线（正向验证） | B-01 探针 --expect-survive 必须绿（绿=Bridge 存活+run cancelled+降级被如实报告；taskkill 缺失时降级回退只杀直接子进程，detached 孙进程残留属 §7.4 文档化边界，如实计数）；未接线副本必须红（崩溃） |

每条：注入→跑→红（日志）→恢复→跑→绿（日志），两份日志入证据。

## 7. 诚实边界

1. **真实浏览器孤儿未验证**：本树缺 Playwright CLI/浏览器（环境阻断）。node 三层树 harness 是本次实测口径；W2 ATS-107 的真浏览器记录只作背景。
2. **B-01 修复未在真实 index.mjs 上生效**：index.mjs 由 H 泳道独占，本泳道交付模块+接线说明+接线副本验证；集成者接线前，产品本体仍带 B-01。
3. **B-03 是先于本任务已修复的缺陷**（509dd12）；本项交付其形式化模块、回归与负控，不声称「本次修复了 B-03」。
4. **taskkill 不可用时的回退是降级**：直杀只覆盖直接子进程，孙进程可能残留（结果如实报 degraded）；本沙箱父子连带语义掩盖该残留，未在真实无 taskkill 机器实测。
5. **POSIX 路径未真机实测**（本机 win32）：组杀/升级逻辑经注入 killFn 的 UT 覆盖。
6. 超时口径：killTree 的 timeoutMs 是「杀树请求的等待上限」，不是运行超时策略（运行级超时属后续任务，WBS 本行未列验收）。
7. 沙箱进程语义（§1.4）已如实登记；孤儿结论只在 detached harness 口径下成立。