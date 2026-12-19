# ATS-405 evidence｜Generator：TestIntent → Playwright 草稿

本目录是 ATS-405 的实测证据。日志头部写明它描述的 commit 锚点与
node/platform；测试零依赖（`node --test`，仓库无 node_modules）。

## 复现

```bash
node tools/ats405-probes/probe-generator.mjs            # 可行性探针 8 项
node --test tests/ats405-generator.test.mjs             # UT 30 例
node --test tests/ats405-generator-it.test.mjs          # 全链 IT 11 例
node --test tests/ats405-generator-mutation.test.mjs    # 变异负控 5 例
node --test tests/ats404-planner.test.mjs tests/ats404-planner-it.test.mjs tests/ats404-planner-mutation.test.mjs  # ATS-404 回归

# WBS 行同步（只在副本上自验；真实 docs/WBS.xlsx 由集成者统一写）
python tools/ats405-probes/verify_wbs_copy.py           # 幂等/任意顺序/派生总览/缺日志拒写/真实 WBS 未动
```

## 日志

| 文件 | 内容 | 结果 |
|---|---|---|
| `01-probe-generator.log` | 探针 8 项（离线 planner/模板映射确定性/回退链兼容/注入协议路径/wx 拒覆盖/守卫承重/溯源可复算/.draft 不被收集），结论见 `PROBE.md` | **8 PASS / 0 FAIL** |
| `02-generator-ut.log` | UT 30 例（确定性映射与转义、溯源逐项复算、校验拒绝、候选写入/拒覆盖/白名单、执行拒绝、契约） | **30 pass / 0 fail** |
| `03-generator-it.log` | 全链 IT 11 例（planner→generator 离线全链实测 fetch 零调用；回环假端点两种协议；handler 真实 HTTP；node 直跑负控；测试树逐文件摘要不变） | **11 pass / 0 fail** |
| `04-generator-mutation.log` | 变异负控 5 例（M1 执行拒绝 / M2 覆盖保护 / M3 溯源头 / M4 文件守卫 / M5 executable 闸） | **5 pass / 0 fail（5/5 变红）** |
| `05-regression-ats404.log` | ATS-404 回归（planner UT/IT/mutation） | **44 pass / 0 fail** |
| `06-wbs-copy-verify.log` | 更新器副本自验：两遍逐字节相同、与 ATS-218 更新器任意顺序共存、总览派生一致、缺日志拒写、真实 WBS 未被写 | **RESULT: OK（6/6）** |

## 这些日志证明了什么

- **草稿不覆盖已有代码**：草稿只写入显式候选目录，文件名白名单
  `<intentId>.spec.mjs.draft`，`existsSync` 预检 + `flag:'wx'` 双保险；目标
  存在报 `GENERATOR_TARGET_EXISTS`（拒绝而非另名，无影子副本），已有文件
  逐字节不变（UT/IT 都实测，含失败路径）。变异负控 M2 证明覆盖保护承重。
- **可复现溯源**：每份草稿带 intentId + intentDigest + inputSha256
  （createdAt 除外，读者可复算）+ 模板/Prompt 版本 + promptSha256 +
  provider{id,kind,model}；确定性路径如实标 `deterministic`，注入路径标
  `model` 并记 `describe().model`。文件头只嵌入可复现子集——同一输入跨时刻
  重新生成得到**逐字节相同**的文件。溯源缺失/篡改结构化报错（M3 证明承重）。
- **草稿默认不可执行**：`.draft` 后缀不被 Playwright testMatch 收集、node
  拒载（实测 ERR_UNKNOWN_FILE_EXTENSION）；即使改名 `.mjs` 直跑，顶部无条件
  守卫先于任何测试代码触发（正文动态 import；真实 node 进程实测）；
  `executeDraft()` 恒拒。M1/M4/M5 证明三道闸承重。ATS-408 审批链交付前
  只提供提案（正文全部 `test.fixme` 占位）。
- **复用既有抽象**：ATS-403 provider 抽象 + 回退链（默认本地确定性 provider
  实测零网络；注入 `createAiProvider` 后 openai-chat 与 anthropic-messages
  全链走通）；ATS-404 `validateTestIntent` 证据校验原样复用（回归 44 全绿）。
- **handler 导出待接线**：`createGeneratorHandler({ generator, candidateDir })`
  与 ATS-309 impact handler 同口径（处理返回 true/不匹配返回 false），
  `POST /api/generator/draft`（只提案不落盘）、`POST /api/generator/candidates`
  （写候选区，重复 409）、`GET /api/generator/contract`；错误结构化码，
  意外失败脱敏为 `GENERATOR_INTERNAL_ERROR`（真实 HTTP 实测不回显路径）。
  集成者在 `/api/` 会话闸门后挂载；本泳道不改 `server/index.mjs`。

## 边界（没有证明什么）

- **未用真实模型服务与真实凭据端到端验证**：本机无模型凭据，全部走本地
  确定性 provider、mock transport 或回环假端点；不发起任何真实外网调用。
- 确定性映射是**语法级**模板规则（意图元素→占位用例），不声称语义级脚本
  合成；语义增强属注入真实模型后的路径。
- **真实 Playwright/浏览器运行未验证**：桩 `@playwright/test` 只用于负控
  （登记用例不跑浏览器）；草稿落地执行属 ATS-408 审批链与平台侧。
- **未挂 Bridge 路由**：交付面是模块级 API + handler 导出；挂载后的 Bridge
  进程路由未实测（接线属集成者）。
- 本目录不含校验和日志（CHECKSUMS 由集成者统一重算）。