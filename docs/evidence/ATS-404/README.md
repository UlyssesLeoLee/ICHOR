# ATS-404 evidence｜Planner：需求拆解、边界与负向用例

本目录是 ATS-404 的实测证据。日志头部写明它描述的 commit 锚点与
node/platform；测试零依赖（`node --test`，仓库无 node_modules）。

## 复现

```bash
node --test tests/ats404-planner.test.mjs           # UT 32 例
node --test tests/ats404-planner-it.test.mjs        # 全链 IT 8 例
node --test tests/ats404-planner-mutation.test.mjs  # 变异负控 4 例
node --test tests/ai-adapter.test.mjs tests/ai-api.test.mjs tests/agent.test.mjs tests/agent-api.test.mjs  # ATS-401/403 回归

# WBS 行同步（只在副本上自验；真实 docs/WBS.xlsx 由集成者统一写）
cp docs/WBS.xlsx .wbs-copy.xlsx
python tools/update_wbs_ats404.py --xlsx .wbs-copy.xlsx   # 连跑两遍逐字节相同
```

## 日志

| 文件 | 内容 | 结果 |
|---|---|---|
| `01-planner-ut.log` | UT 32 例（拆解确定性、证据可复算、执行拒绝、审批交接、注入 provider 路径） | **32 pass / 0 fail** |
| `02-planner-it.log` | 全链 IT 8 例（回环假端点 + mock transport，两种协议；freePort，无端口字面量） | **8 pass / 0 fail** |
| `03-planner-mutation.log` | 变异负控 4 例（M1 可直接执行 / M2 放行可执行标记 / M3 缺证据 / M4 篡改摘要） | **4 pass / 0 fail（4/4 变红）** |
| `04-regression-ats401-403.log` | ATS-401/403 回归（ai-adapter / ai-api / agent / agent-api） | **209 pass / 0 fail** |
| `05-wbs-copy-verify.log` | 更新器副本自验：两遍逐字节相同、与 ATS-218 更新器任意顺序共存、总览派生一致、真实 WBS 未被写 | **RESULT: OK** |

## 这些日志证明了什么

- TestIntent 是结构化的（标题/前置/步骤/边界/负向用例），**每个元素**都带
  `requirementId + 原文子串 + 可复算 SHA-256` 的证据引用；漏标、越界、
  非原文子串、篡改摘要分别被结构化错误拒绝，不静默补造。
- **不能直接执行**：`executable=false` 硬标记 + 意图冻结；
  `executeTestIntent()` 无条件拒绝；`handoffForGenerator()` 要求绑定
  意图 id 与实质摘要的审批记录，返回交接描述符后仍不执行。
  变异负控 M1/M2 证明这两道闸是承重的（去掉即变红）。
- 复用 ATS-403 provider 抽象：默认本地确定性 provider **实测零网络**
  （注入计数 fetch 未被调用）；注入 `createAiProvider` 后 openai-chat 与
  anthropic-messages 两种协议全链走通（回环假端点/mock transport）。
- Planner 不写任何文件：IT 断言调用前后工作区逐文件摘要一致（成功与
  失败路径都断言）。
- 拆解是确定性的：同一份需求两次 plan 深度相等；id 由需求内容派生，
  与时钟无关。

## 边界（没有证明什么）

- **未用真实模型服务与真实凭据端到端验证**：本机无模型凭据，全部走本地
  确定性 provider 或回环假端点；不发起任何真实外网调用。
- 本地拆解是**语法级**确定性规则（句子切分 + 关键词），不声称语义级
  需求理解；语义理解属注入真实模型后的增强路径。
- 不生成可执行脚本（Generator 属后续任务）、不执行、不落盘意图。
- **未挂 Bridge 路由**：本泳道不改 `server/index.mjs`；交付面是模块级 API
  （`server/ai/planner.mjs`，经 `server/ai/index.mjs` 导出），接线属集成者。
- 本目录不含校验和日志（CHECKSUMS 由集成者统一重算）。