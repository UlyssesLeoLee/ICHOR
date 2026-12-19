# ATS-411 evidence｜失败诊断工作台（置信度与人工定性）

本目录是 ATS-411 的实测证据。日志 01–06 由
`docs/evidence/ATS-411/capture-evidence.sh` 生成，**可重跑**；日志头部写明
它描述的 commit、node 版本与平台。本任务**不产校验和日志**（校验和由
集成者统一重算）。

## 复现

```bash
# 测试证据（01–06，只跑定向测试：ats411-* + ATS-410 triage 回归）
bash docs/evidence/ATS-411/capture-evidence.sh

# WBS 更新器副本自验（07；只写副本，不写真实 docs/WBS.xlsx）
python docs/evidence/ATS-411/verify-wbs-copy.py

# wbs_common 回归（08）与共享端口审计
python tools/test_wbs_common.py
python tools/test_wbs_common_helpers.py
node tools/ats101-probes/scenario-d-port-audit.mjs
```

## 日志

| 文件 | 内容 | 结果 |
|---|---|---|
| `01-node-test-ats411-confidence-ut.log` | 置信度 UT：确定性、权重和=1、可重算、阈值、flaky/缺证据降分、不改分类 | **11 pass / 0 fail** |
| `02-node-test-ats411-verdict-ut.log` | 定性状态机与审计 UT：合法/非法迁移、必填字段、留痕、重放、追加失败不落状态、期望值载荷拒绝、triageScope | **17 pass / 0 fail** |
| `03-node-test-ats411-it.log` | 模块级全链 IT（真实 HTTP + JSONL 审计落盘）：triage→诊断→定性→审计可查；改判/撤销留痕；重启重放；只读证明；拒绝路径 | **9 pass / 0 fail** |
| `04-node-test-ats411-panel.log` | 组件静态断言 + 内核零写入边界检查（均带负控） | **9 pass / 0 fail** |
| `05-node-test-ats411-mutation.log` | 变异负控：删期望值闸 / 删审计追加 / 删非法迁移闸，副本均变红（真树不动） | **3 pass / 0 fail** |
| `06-regression-triage.log` | ATS-410 回归（tests/triage.test.mjs + tests/triage-api.test.mjs） | **47 pass / 0 fail** |
| `07-wbs-copy-verify.log` | 更新器副本自验：连跑两遍逐字节相同；外来【ATS-410】标记块共存且按规范序；总览=totals() 派生；缺证据拒写；真实 WBS 逐字节未动 | **RESULT: OK（7 项）** |
| `08-wbs-helpers-regression.log` | wbs_common 回归（test_wbs_common.py + test_wbs_common_helpers.py，含「更新器 marker 必须注册」检查） | **exit 0 / exit 0** |

合计：ATS-411 新增 49 项测试全绿 + ATS-410 回归 47 项全绿。
共享端口审计（`node tools/ats101-probes/scenario-d-port-audit.mjs`）实测
**RESULT: OK**——本任务的文件不携带端口字面量（面板负控的端口由片段拼接）。

## 这些日志证明了什么

- **置信度不是黑盒**：五因子、权重和恒为 1、每因子带理由，分值=加权和，
  读者可重算（UT 与 IT 都做了重算断言）；缺证据、高 flaky 率、证据完整性
  失败都会降分，未知输入取中性值并**在理由里明说**。
- **定性是封闭状态机**：pending→误报/复现/需开发修复；改判须为不同态、
  撤销回 pending；非法迁移（含 pending 上撤销、同态重复定性）一律拒绝。
- **无审计的定性不存在**：状态=审计日志的重放，先追加成功才生效；
  追加失败状态不变（UT）；撤销/改判不删旧条目；重启重放同一 JSONL 得
  同一状态（IT）。
- **不自动改期望值**：内核零写入路径（静态检查+坏副本负控）；期望值载荷
  字段一律拒绝（8 个字段逐一实测）；全链后状态文件与测试脚本**逐字节不变**
  （IT）；三条变异负控证明三道闸各自承重。

## 没有证明什么（ST 边界，如实记录）

1. **组件级浏览器 ST 未验证**：本泳道无浏览器自动化环境，仓库无
   node_modules 且本任务不装依赖。组件只交付**静态断言**（三态按钮、
   理由/操作者必填、审计历史、置信度展示、无写期望值路径、无端口字面量，
   均带负控）；真实浏览器里的渲染、点击、键盘流**未实测**。
2. **TSX 未经编译/类型检查**：本机无 tsc、无 node_modules；组件的
   Next.js 构建与类型检查属集成者（泳道 B）接线后的构建验证。
3. **真实 Bridge 端到端未验证**：路由与组件以**导出交付**，
   `server/index.mjs` 与 `page.tsx` 属泳道 B 独占，本任务未挂载。
   IT 在模块级 HTTP 服务器（freePort + 真实 JSONL 落盘）上全链实测；
   挂载后的端到端属集成者验证。
4. **审计无外部防篡改**：追加式日志，与 ATS-402 外传审计同一边界，
   不宣称 WORM。

**复现步骤（集成者接线后）**：按 docs/50-ATS411-DIAGNOSIS.md §6 挂载路由与
组件 → `npm start`（默认端口 ATS_PORT）→ 打开运行详情 → 诊断面板 →
填操作者/理由 → 点三态按钮/改判/撤销 → 核对审计历史与
`diagnosis-audit.jsonl`。

## WBS 状态建议

**待审核**（O=100%、剩余 0）：模块级验收全实测通过，但上述第 1–3 项
环境/泳道边界未验证，按状态纪律不得自称「已完成」。更新器
`tools/update_wbs_ats411.py` 只在副本上自验（07 号日志），真实
`docs/WBS.xlsx` 由集成者回合写入。