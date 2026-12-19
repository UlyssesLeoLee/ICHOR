# ATS-312 证据（UT/IT/ST 覆盖矩阵、缺口与报表导出）

本目录是 **ATS-312（覆盖矩阵 + 明细复算对账 + 报表导出 + 矩阵 UI）** 的实测
证据。每一份 log 都是**某条命令在这台机器上真的打印出来的东西**，不是对它
的描述。每份 log 的头部写明它描述的是哪一个 commit（`commit : <sha>`）、
node 版本与平台——没有树依附的数字会在别的泳道一碰目录就过期。

采集脚本：`tools/ats312-probes/collect-evidence.sh`
（一次跑完 6 步，最后一行是 `RESULT: OK -- every step of the ATS-312
evidence collection passed.`）。

## ログの一覧

| ログ | 手順 | 実測結果 |
|---|---|---|
| `01-node-test-ats312-coverage-ut.log` | `node --test tests/ats312-coverage.test.mjs` | **tests 19 / pass 19 / fail 0** |
| `02-node-test-ats312-coverage-it.log` | `node --test tests/ats312-coverage-it.test.mjs` | **tests 10 / pass 10 / fail 0**（导出 handler 挂真实 HTTP：token 闸门→矩阵→对账→三种格式导出，CSV 明细行数与总数复算一致）|
| `03-node-test-ats312-mutation.log` | `node --test tests/ats312-coverage-mutation.test.mjs` | **tests 5 / pass 5 / fail 0**（5 变异全部被守卫捕捉）|
| `04-node-test-ats312-ui.log` | `node --test tests/ats312-coverage-ui.test.mjs` | **tests 9 / pass 9 / fail 0**（组件静态断言；浏览器渲染 ST 未运行，见下）|
| `05-node-test-ats307-309-regression.log` | `node --test tests/ats307-*.test.mjs tests/ats309-*.test.mjs`（5 个文件） | **tests 100 / pass 100 / fail 0** |
| `06-wbs-update.log` | `python tools/update_wbs_ats312.py --xlsx <副本>`（两遍 + 与 ats218 双序共存） | 幂等字节一致；双序共存字节一致；ATS-312 行=待审核/1/0；总览派生值与表一致；**真实 WBS 未写** |

## 负控的判别力（为什么这些数字值得信）

任务要求的两条负控全部落地且**有判别力**（变异体失去性质、真实模块保持
性质，两个方向都断言；读源码锚点替换前做 CRLF→LF 归一化）：

* **总数不可复算必须变红**（M1）：covered 总数改为行数 → 矩阵自带的
  `reconciliation.ok:false` 并指名 `total-mismatch`；真实矩阵对账一致。
* **失败被计为覆盖必须变红**（M2）：failed 分支并入 covered → FR-003
  （旧过新败）被误标覆盖；真实模块保持 failed，且真实 reconcile 对变异
  矩阵交叉检查报 `bucket-mismatch`。
* 另有三条加固：M3 破坏「最近」排序（旧过掩盖新败）变红；M4 对账短路
  （恒 ok）后注入篡改 totals 变红；M5 unknown 计为通过（环境阻断变覆盖）
  变红。

## 三态判定的实测覆盖（夹具一需求一事实）

FR-001 全通过→覆盖；FR-002 旧败新过→覆盖（最近通过）；FR-003 旧过新败→
**失败**（307 的 bestCoverage 仍说 verified——两个问题的对照在矩阵行内
可见）；FR-004 从未运行→未验证（no-run）；FR-005 无用例→未验证
（no-testcase）；FR-006 环境阻断→未验证（outcome-unknown，unknown 不是
passed）。并列最大时间戳的 run 全组聚合：失败不被并列的通过掩盖（UT-007），
pass+unknown 并列仍是 unknown（UT-008）。

## 边界与未验证项（如实记录）

* **矩阵 UI 的浏览器渲染 ST：未验证。** 本泳道无 node_modules、无浏览器
  环境，`CoverageMatrix.tsx` 未经编译与类型检查，只有静态结构断言
  （04 号日志）。复现步骤：集成者 `npm install` 后按 docs/57 §7 把
  `<CoverageMatrix />` 挂进页面，`npm start`（默认端口 ATS_PORT），打开
  矩阵页核对三态计数、对账徽标、级别表、筛选与三种格式导出。
* **handler 挂载后的真实 Bridge 端到端：未验证。** `server/index.mjs` 属
  集成者（泳道独占），本任务 IT 为模块级 handler 的真实 HTTP 全链
  （02 号日志）。集成者按 docs/57 §6 在 `/api/` 会话闸门之后挂
  `createCoverageHandler({ store, root: ROOT })`。
* transcript 型 run 无时钟：并列时间戳聚合是设计决定（docs/57 §3.1），
  不是对真实执行时序的还原；带 startedAt 的 runtime run 恒优先。
* 本目录不含校验和日志（校验和由集成者集中重算）。