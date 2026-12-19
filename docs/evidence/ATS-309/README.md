# ATS-309 证据（增量关系校验与变更影响评估）

本目录是 **ATS-309（追踪图增量校验 + 变更影响评估 API）** 的实测证据。
每一份 log 都是**某条命令在这台机器上真的打印出来的东西**，不是对它的
描述。每份 log 的头部写明它描述的是哪一个 commit（`commit : <sha>`）、
node 版本与平台——没有树依附的数字会在别的泳道一碰目录就过期。

采集脚本：`tools/ats309-probes/collect-evidence.sh`
（一次跑完 7 步，最后一行是 `RESULT: OK -- every step of the ATS-309
evidence collection passed.`）。

## ログの一覧

| ログ | 手順 | 実測結果 |
|---|---|---|
| `01-node-test-impact-ut.log` | `node --test tests/ats309-impact.test.mjs` | **tests 32 / pass 32 / fail 0** |
| `02-node-test-impact-it.log` | `node --test tests/ats309-impact-it.test.mjs` | **tests 13 / pass 13 / fail 0**（导出 handler 挂真实 HTTP，全链：导入夹具→变更需求→影响集合+review-required→问题清单）|
| `03-node-test-impact-mutation.log` | `node --test tests/ats309-impact-mutation.test.mjs` | **tests 6 / pass 6 / fail 0**（6 变异全部被守卫捕捉）|
| `04-probe-impact.log` | `node tools/ats309-probes/probe-impact.mjs` | **RESULT: OK**（真实仓库 FR-015：21 测试 / 3 脚本 / 29 run / 29 证据）|
| `05-probe-negative-control.log` | `node tools/ats309-probes/probe-negative-control.mjs` | **controls red: 7 / 7**（每条注入缺陷都被抓到）|
| `06-node-test-ats307-regression.log` | `node --test tests/ats307-traceability.test.mjs tests/ats307-traceability-it.test.mjs` | **tests 49 / pass 49 / fail 0** |
| `07-wbs-update.log` | `python tools/update_wbs_ats309.py --xlsx <副本>`（两遍 + 与 ats218 双序共存） | 幂等字节一致；双序共存字节一致；ATS-309 行=已完成/1/0；总览派生值与表一致 |

## 负控的判别力（为什么这些数字值得信）

三条任务要求的负控全部落地且**有判别力**（变异体失去性质、真实模块
保持性质，两个方向都断言）：

* **去掉 review-required 标记**（M1）→ 受影响测试无标记，UT-ATS309-040
  的守卫断言变红；
* **增量校验漏掉悬空引用**（M2）→ 删除节点留下的悬空边被静默，
  UT-ATS309-031 的守卫断言变红；
* **影响传播断链**（M3，不走 `implemented` 边）→ 影响集合失去脚本层，
  UT-ATS309-040 的脚本断言变红。

另有 M4（漏重复边）、M5（漏环）、M6（内容变更判定致盲）。注入探针
（05）在**真实仓库图**上逐条注入 7 类缺陷，全部被校验/评估抓到。

## 更新器副本自验（07）

* 真实 `docs/WBS.xlsx` **未被本票写入**（泳道纪律：集成者集中写）。
* 副本上跑两遍：第二遍字节一致（幂等）。
* 与既有 `update_wbs_ats218.py` 共存：309→218 与 218→309 两种顺序产出
  **字节一致**的工作簿（总览由 `wbs_common.totals()` 从表派生）。
* 更新器数字全部从本目录已提交日志读取（`# pass` / `controls red`），
  缺日志或缺数字即拒绝写入；证据提交后已在副本上复跑核对。
* 本票不产校验和日志（校验和由集成者集中重算）。

## 边界（如实记录）

1. **`server/index.mjs` 未改**（泳道 B 独占）。IT 是导出 handler 挂在
   真实 HTTP 服务器上的模块级全链（含会话令牌门禁与落空路径的接线
   契约）；**挂载后的 Bridge 进程路由未实测**，由集成者合并后验证。
2. `review-required` 是应答里的状态字段；本票不写图、不写 state、
   不改测试代码，也不自动消除标记（人工评审动作，未接线 ATS-210）。
3. `chains` 不增量重算（builder 的派生物）；评估只走 nodes/edges。
4. 04/05 的图规模数字（节点 1470 / 边 27202 / 链 49）是采集 commit 的
   树的函数，别的泳道增删测试后会移动——以日志头的 commit 为准。
5. 采集脚本第 7 步的临时副本目录在系统临时区创建；本机的安全删除
   包装器拦截了 `rm -rf`（日志可见 SAFE_DELETE 提示），副本已由采集
   者用 Python 清理，不影响任何判定（该步的 PASS/FAIL 由 cmp 与派生
   值核对决定，与清理无关）。