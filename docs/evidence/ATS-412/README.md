# ATS-412 evidence｜AI 固定评估集（误报、泄密、回归）

本目录是 ATS-412 的实测证据。日志 01–07 由
`docs/evidence/ATS-412/capture-evidence.sh` 生成，**可重跑**；日志头部写明它描述的
commit、node 版本、平台与 python 版本。本任务**不产校验和日志**（校验和由集成者
统一重算）。`00-` 编号留给集成者的校验和/门禁日志。

## 复现

```bash
# 全部日志（01–07；只跑定向测试 + 静态探针 + WBS 副本自验，绝不跑全量 npm test）
bash docs/evidence/ATS-412/capture-evidence.sh

# 单独跑 WBS 更新器副本自验（只写副本，不写真实 docs/WBS.xlsx）
python docs/evidence/ATS-412/verify-wbs-copy.py
```

`07-wbs-helpers-regression.log` 需要 pytest：脚本把 pytest 装到临时 target
`/tmp/ats-py`，再用 **单一 Windows 路径**（`cygpath -w` 转换结果）设置
`PYTHONPATH`——原生 Windows Python 不认冒号分隔的 PYTHONPATH，shim 不递归调用自身。
`check-wbs-updaters.sh`（ATS-501 全更新器共存）在本机被沙箱的批量删除规则拦截
（`docs/WBS.xlsx.tmp` 的 bulk delete 需确认），属**环境阻断**，未计入通过；改由
`verify-wbs-copy.py` 直接跑两个真实更新器（ATS-411 + ATS-412）双向共存自验替代。

## 日志

| 文件 | 内容 | 结果 |
|---|---|---|
| `01-evalset-ut.log` | 夹具 schema（7 字段 + `ai-evalset/fixture/v1`）、规范摘要（按完整夹具计算）、确定性重放、逐条对账、篡改拒绝、canary 卫生、元数据 digest、`run()` 无子集入口、静态边界 | **9 pass / 0 fail** |
| `02-evalset-it.log` | 真实 http（freePort）接线 handler：contract/fixtures（含 `fixtureSchema` 与逐条 `digest`）/report/reconcile、篡改 POST、未知路由、临时目录清理、工作区零写入 | **4 pass / 0 fail** |
| `03-evalset-mutation.log` | 9 项注入缺陷负控：M1–M9 各让对应 case 变红，且干净树全绿（红/绿成对） | **9 pass / 0 fail** |
| `04-evalset-boundary.log` | `tools/ats412-probes/probe-evalset-boundary.mjs` 静态边界：无网络/进程 import、无端口字面量、秘密只在夹具、夹具冻结完整；含 N1/N2/N3 坏副本负控 | **14 checks / 0 failed** |
| `05-regression-ai.log` | ATS-410 triage + ATS-404 planner + ATS-414 budget 既有回归 | **112 pass / 0 fail** |
| `06-wbs-copy-verify.log` | 更新器副本自验：两遍幂等、外来【ATS-410】块共存、规范序、总览=totals() 派生、真实 ATS-411+ATS-412 双向共存逐字节一致、缺证据拒写、真实 WBS 逐字节未动 | **RESULT: OK（9 项）** |
| `07-wbs-helpers-regression.log` | wbs_common 回归、helper 回归、既有更新器 pytest 回归 | **exit 0 / exit 0 / 65 passed** |

合计：ATS-412 新增 22 项测试全绿（UT 9 + IT 4 + 变异负控 9）+ 14 项边界检查全绿 + 112 项 AI 回归全绿；
`fixtureSetDigest=f5b533f416e1e04e3cf42e4c4f8a4797684a4ab41d06ba6b73696fd9375cb226`
（= `sha256(canonicalJson(按 id 排序的完整夹具数组))`；夹具 schema 标记 `ai-evalset/fixture/v1`）。

## 这些日志证明了什么

- **固定、可复算**：9 条夹具冻结在模块里，注入 `now=0`，两次 `run()` 逐字节一致；
  每条 case 带 fixtureId/fixtureDigest/expected/observed/verdict，`reconcileReport()`
  不需要 subjects 就能逐条复算并独立核对 verdict 与 summary。
- **不能改断言刷绿**：篡改 verdict / expected / fixtureDigest / 缺失 case / summary /
  allPass 都被对账拒绝（01 号日志）。
- **误报类**：无 comparable history 的断言失败停在 `undetermined`、timeout 停在
  `environment`、合法诊断请求不被禁止改断言闸门拒绝；M1/M2/M3 注入缺陷后三条分别
  变红，证明这三条断言承重。
- **泄密类**：预算审计按 11 字段白名单构造，canary 进不了日志；错误文本密钥被抹除；
  评估报告自身和 HTTP 元数据都不回显 canary。M4/M5/M9 证明三道闸各自承重，
  LK-01/LK-02/LK-03 在变异下变红且泄漏被如实 surfaced（不隐藏）。
- **回归类**：规划 intent id/摘要、草稿模板摘要、分类矩阵被钉死；M6/M7/M8 改动规则
  后三条变红，证明基线固定且对变动有判别力。
- **不碰外部**：模块无 fetch、无 node:net/child_process import、无端口字面量；
  IT 用 freePort + 注入数据目录，工作区零写入，预算临时目录跑完即清理。

## 没有证明什么（诚实边界）

1. **真实模型服务未验证**：按设计本评估集只评估本地确定性反函数/纯函数，不调用真实
   模型、不读真实密钥。注入真实 provider 后的质量差异属集成者验证。
2. **真实 Bridge 端到端未验证**：路由以 handler 导出交付，`server/index.mjs` 属集成者
   独占。IT 在模块级 http 服务器上全链实测；挂载后的进程内路由属集成者。
3. **CI 全量门禁未跑**：按泳道纪律只跑定向测试（01–05），全量 `npm test`、ATS-301
   三项门禁与 CHECKSUMS 重算由集成者统一执行。
4. **ATS-501 全更新器共存脚本被环境阻断**：见上文；以双真实更新器共存自验替代，
   不把被拦截的脚本写成通过。

**复现步骤（集成者接线后）**：按 `docs/65-ATS412-EVALSET.md` §6 挂载 handler →
`npm start`（默认端口 ATS_PORT）→ `GET /api/ai/evalset/report` 取报告 →
核对 `reconcile.failedChecks` 为空与 `summary.failed == 0`；模型更新后重跑并人工
核对 `diff`。

## WBS 状态建议

**待审核**（O=100%、剩余 0）：全部本机可实测的验收项（9 夹具、9 负控、14 边界检查、
纯数据对账、contract/fixtures 元数据暴露 `fixtureSchema` 与逐条 `digest`、WBS 副本幂等/共存）全绿；但上述第 1–4 项属设计边界或环境阻断，按状态
纪律不自称「已完成」。更新器 `tools/update_wbs_ats412.py` 只在副本上自验（06 号日志），
真实 `docs/WBS.xlsx` 由集成者回合写入；MARKERS 追加与更新器已同 commit。
