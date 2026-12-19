# ATS-310 证据（React Flow 血缘图、筛选和节点联动）

本目录是 **ATS-310（血缘图谱视图 + 点击联动 + 孤立节点提示 + 筛选）** 的
实测证据。每一份 log 都是**某条命令在这台机器上真的打印出来的东西**，
不是对它的描述。每份 log 的头部写明它描述的是哪一个 commit
（`commit : <sha>`）、node 版本与平台——没有树依附的数字会在别的泳道
一碰目录就过期。

采集脚本：`docs/evidence/ATS-310/capture-evidence.sh`
（一次跑完 6 步，最后一行是 `RESULT: OK -- every step of the ATS-310
evidence collection passed.`）。

## ログの一覧

| ログ | 手順 | 実測結果 |
|---|---|---|
| `01-node-test-ats310-lineage-ut.log` | `node --test tests/ats310-lineage.test.mjs` | **tests 13 / pass 13 / fail 0**（投影/去重/孤立/筛选/联动/确定性布局）|
| `02-node-test-ats310-lineage-it.log` | `node --test tests/ats310-lineage-it.test.mjs` | **tests 8 / pass 8 / fail 0**（**真实 Bridge 进程**：ATS_DATA_DIR 隔离 + freePort 取 ATS_PORT；摘要 requirementIndex 枚举→逐需求下钻→投影→孤立集合与「链无用例」集合一致→联动明细→筛选无悬空边）|
| `03-node-test-ats310-mutation.log` | `node --test tests/ats310-mutation.test.mjs` | **tests 4 / pass 4 / fail 0**（4 变异全部被守卫捕捉）|
| `04-node-test-ats310-graphview.log` | `node --test tests/ats310-graphview.test.mjs` | **tests 9 / pass 9 / fail 0**（组件静态断言；浏览器渲染 ST 未运行，见下）|
| `05-node-test-ats307-309-312-regression.log` | `node --test tests/ats307-* tests/ats309-* tests/ats312-*`（9 个文件） | **tests 143 / pass 143 / fail 0**（builder.checks 加法扩展后全绿）|
| `06-wbs-update.log` | `python tools/update_wbs_ats310.py --xlsx <副本>`（两遍 + 与 ats312/ats218 双序共存） | 幂等字节一致；双序（310→312→218 与 218→312→310）共存字节一致；ATS-310 行=待审核/1/0；总览派生值与表一致；**真实 WBS 未写** |

## 负控的判别力（为什么这些数字值得信）

四条负控全部落地且**有判别力**（变异体失去性质、真实模块保持性质，两个
方向都断言；读源码锚点替换前做 CRLF→LF 归一化）：

* **M1 孤立判定致盲**（恒返回空）→ 无用例需求 FR-B 不被报告；真实变换
  指名 FR-B。
* **M2 状态筛选短路**（恒真）→ 非目标状态泄漏；真实筛选只留 PASS 用例。
* **M3 联动明细丢证据** → 侧栏数据无 Evidence；真实明细带证据文件。
* **M4 血缘断边**（covers 边被删）→ 需求成假孤立；真实投影保持边且
  需求不孤立。

## 数据链的实测口径

* 数据**全部**来自既有只读端点 `/api/traceability`：摘要的
  `checks.requirementIndex` 是 `server/traceability/builder.mjs` 的纯加法
  枚举扩展（摘要路由原样转发 `checks`，`server/index.mjs` 一行未改），
  逐需求 `?requirement=KEY` 下钻是 ATS-307 的既有回答。
* IT 走的是**真实 Bridge 进程**（spawn `server/index.mjs`），不是模块级
  替身：枚举数与 chains 数一致、每个枚举键都能下钻、孤立需求集合与
  服务端「链无用例」集合完全一致、联动证据数与 trace 一致、筛选后无
  悬空边、两次投影 deepEqual 一致。

## 边界与未验证项（如实记录）

* **React Flow 浏览器渲染 ST：未验证。** 本泳道无 node_modules、无浏览器
  环境，`@xyflow/react` 未安装，`GraphView.tsx` 未经编译与类型检查，
  只有静态结构断言（04 号日志）；渲染、点击交互、筛选控件的可用性
  未实测。复现步骤：集成者 `npm install` 后按 docs/58 §4 把
  `<GraphView onRequirementSelect={...} />` 挂进页面，`npm start`
  （默认端口 ATS_PORT），打开图谱视图：核对三类节点与边、点击
  Requirement 看侧栏用例/Evidence、核对孤立横幅与类型/状态筛选。
* **页面内组件 fetch→渲染的端到端：未验证。** page.tsx 属集成者；
  组件数据路径只有静态断言，变换层对真实端点载荷的适配已由 02 号
  日志实测。
* 本目录不含校验和日志（校验和由集成者集中重算）。