# ATS-405 Generator 可行性探针（W3 波次2 泳道L）

- 分支：`agent/w3/generator`｜基线锚点：`e1f60bb`（探针脚本与日志随探针 commit 入库）
- 脚本：`tools/ats405-probes/probe-generator.mjs`（幂等；只读被探针源码；**不真发外网**；不写仓库树）
- 日志：`01-probe-generator.log`（头部带 commit/node/platform）
- 口径：先探针后实施；探针不通过则只交探针证据、不实施、状态不翻转。

## 结论

**通过：8/8 判定全部 PASS，0 FAIL。本机无外部模型服务时，TestIntent → Playwright
草稿的确定性生成路径可行，放行实施。**

| # | 判定面 | 结果 |
|---|---|---|
| P1 | planner 本地确定性 provider 离线产出 TestIntent（fetch 计数实测 0） | PASS |
| P2 | TestIntent → 模板化 Playwright 草稿的确定性映射原型：两次渲染逐字节一致，步骤/边界/负向用例全覆盖，标题 JSON 转义 | PASS |
| P3 | 本地确定性 generator 形状 provider 走既有 `createFallbackChain`（role=generator / outputKind=playwright-draft，零网络） | PASS |
| P4 | 注入 `createAiProvider` + mock transport 的协议翻译路径对 generator 请求成立（openai-chat，模型信息可从 `describe()` 取得） | PASS |
| P5 | 候选区写入 `flag:'wx'`：目标已存在报 EEXIST，已有文件逐字节不变 | PASS |
| P6 | 执行守卫承重：`.draft` 后缀 node 拒载（ERR_UNKNOWN_FILE_EXTENSION）；改名 `.mjs` 直跑仍被顶部无条件守卫拒绝；去掉守卫后同一草稿在桩 `@playwright/test` 下可跑通（exit 0） | PASS |
| P7 | 溯源可复现：intentDigest / inputSha256（createdAt 除外）/ promptSha256 均可由读者跨运行复算；确定性路径如实标 deterministic | PASS |
| P8 | `.spec.mjs.draft` 后缀不匹配 Playwright 默认 testMatch（不会被收集执行） | PASS |

## 探针过程中的两个 harness 修正（如实记录）

1. 初版 P6 用 `node --experimental-default-type=module` 直跑 `.draft` 文件——实测
   node v22 对未知后缀**仍然拒载**（该 flag 只影响无后缀/`.js`）。这本身是额外
   防线；负控改为「改名 `.mjs` 后直跑」这一真实绕过路径，守卫被证明承重。
2. 初版 P7 的输入哈希把 `createdAt` 算了进去，跨运行不可复算。修正为只覆盖
   实质内容（与 `digestOfTestIntent` 同口径）。

## 对实施的约束（由探针得出）

- 草稿正文用 `const { test, expect } = await import('@playwright/test')`（动态
  import），保证顶部守卫**先于**任何测试框架代码触发（静态 import 会被提升）。
- 草稿文件名 `<intentId>.spec.mjs.draft`：既不被 Playwright 收集，也不被 node
  直接加载；写入只用 `flag:'wx'`，目标存在即结构化拒绝。
- 溯源头以注释嵌入文件首行区，JSON 可被读者解析复算。

## 边界（没有证明什么）

- 未用真实模型服务与真实凭据验证（P4 是注入 mock transport，不发外网）。
- 桩 `@playwright/test` 只登记用例不真跑浏览器；真实 Playwright 运行属后续
  审批/执行链（ATS-408 及平台侧），本草稿默认不可执行。