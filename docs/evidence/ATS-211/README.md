# ATS-211 证据：编辑保存冲突的恢复 UI

分支 `agent/w3/conflict-ui`，设计 commit `a4a611b` → 实现+测试 commit `2f0dabc`
（本目录日志均以 `2f0dabc` 为锚点；更新器与 wbs_common 标记随证据之后的
chore commit 入库）。环境：node v22.23.4，win32 x64；更新器自验用系统
Python 3.13.7（openpyxl 仅只读校验副本）。每份日志头部记录 commit / node /
platform / 实际命令；日志是命令输出本身，不是描述。
本任务无校验和步骤：`CHECKSUMS.sha256` 由集成者统一重算。

## 日志清单与结果

| 日志 | 内容 | 结果 |
| --- | --- | --- |
| `01-node-test-ats211-draft-ut.log` | 草稿持久化 UT（从 page.tsx 逐字提取真实助手函数执行：键隔离/往返/坏数据/恢复判定/备份撤销/配额容错） | pass 10 / fail 0 |
| `02-node-test-ats211-core-ut.log` | 冲突判定 UT（stale 不落地、staleEditConflict 携带当前服务端哈希+相对路径、无宿主路径泄漏、diff 双向可见、无 temp 残留） | pass 6 / fail 0 |
| `03-node-test-ats211-bridge-it.log` | 真实 Bridge IT（freePort()+ATS_DATA_DIR+ATS_PORT）：外部改写→409 富化→GET 比对→重审→无 token 拒绝→带 token 恢复写入→提交点冲突 token 消费→二轮冲突 | pass 11 / fail 0 |
| `04-node-test-ats211-ui-static.log` | 前端静态结构断言（持久化接线、三态按钮、enterConflict 不改草稿、备份先于丢弃、Escape/Enter 优先级、唯一 PUT 且带 token、焦点陷阱、样式） | pass 12 / fail 0 |
| `05-node-test-ats211-st.log` | ST 全旅程（真实 Bridge + page.tsx 真实助手函数）：打开→编辑→两步保存→外部变更→冲突→刷新恢复草稿→比对→恢复保存→再冲突→重载（先备份）→撤销→恢复保存 | pass 9 / fail 0 |
| `06-node-test-ats211-mutation.log` | 变异负控 6 个：M1a 去持久化接线、M1b 掏空 persistDraft、M2a 冲突静默覆盖草稿、M2b 重载无备份、M3a 服务端拆 review 闸（副本树真实 Bridge，无 token PUT 得逞证明 IT 有判别力）、M3b 前端绕闸直写；每个变异体必红、pristine 必绿 | pass 6 / fail 0（6/6 变异被捕获） |
| `07-regression-ats210-ats112.log` | 定向回归：ats210-api/diff + ats112-api/errors/mutation（review 闸与原子提交/提交点复检不被破坏；ats112-mutation 的变异锚点行逐字保留） | pass 28 / fail 0 |
| `08-wbs-updater-copy.log` | 更新器副本自验八节：缺日志拒绝写入、两遍逐字节幂等、与 ats210/ats218 更新器双序共存逐字节一致、总览派生对账、行状态与标记存活、已接受行不降级、openpyxl 双模式只读解析、真实 docs/WBS.xlsx 逐字节未动 | 八节全 PASS，RESULT: OK |

新测试合计 54（10+6+11+12+9+6），定向回归 28。
`tools/update_wbs_ats211.py` 的 note 数字全部从上表日志实测读取；缺日志或
任何 fail≠0 拒绝写入；变异日志必须逐个点名 M1a–M3b 且全绿。
真实 `docs/WBS.xlsx` 未被本任务写入（自验只在 `.wbs-copy-*.xlsx` 副本上，
用后删除）。

## 状态建议：待审核（不是已完成）

交付物是「编辑器冲突交互」。逻辑层验收已全实测：外部变更后草稿不丢
（持久化 UT + ST 刷新恢复）、比对/重载三态（结构断言 + ST 全旅程）、
恢复路径不绕过 review 闸（IT + M3a/M3b 负控）。但本机环境阻断一项：

- **未验证**：`next build` 与真实浏览器内的渲染/焦点/键盘实测。本机仓库
  无 node_modules、缺 next CLI（与 ATS-210 交付时同一边界），冲突对话框
  的 Tab 回绕、autoFocus、Esc 行为只经结构断言与纯函数验证，未在渲染页
  上量过。
- **复现步骤**：`cd apps/studio && npm ci && npx next build`；以默认端口
  （ATS_PORT）起 Bridge，打开工作台 → 编辑脚本 → 外部改写同一文件 → 保存；
  核对三态对话框、Esc 只取消、Tab 焦点回绕、「撤销重载」恢复草稿。

按波次状态纪律（个别项环境阻断 → 待审核 + T 列注记未验证项与复现步骤），
更新器默认写 `待审核`（O=1/P=0，工作已交付、验收归评审）；评审接受后由
集成者 `--status 已完成` 重跑，已接受行不会被降级。

## 复跑方式

```bash
node --test tests/ats211-draft.test.mjs tests/ats211-core.test.mjs \
  tests/ats211-bridge-it.test.mjs tests/ats211-ui.test.mjs \
  tests/ats211-st.test.mjs tests/ats211-mutation.test.mjs
node --test tests/ats210-api.test.mjs tests/ats210-diff.test.mjs \
  tests/ats112-api.test.mjs tests/ats112-errors.test.mjs tests/ats112-mutation.test.mjs
python tools/update_wbs_ats211.py --xlsx .wbs-copy.xlsx   # 仅副本
```

## 边界（如实记录）

- 草稿持久化为 localStorage（同机同浏览器 profile），单槽备份（最近一次
  重载前草稿），不做跨设备同步与多版本历史。
- ST 在系统 API 表面驱动 UI 的确切调用序列并复用 page.tsx 真实助手函数，
  不是渲染页内的浏览器实测（见上「未验证」）。
- 便携 UI（fallback.html）不在本任务文件面内，未同步冲突恢复交互。
- 端口全部经 freePort()/ATS_PORT，新代码与文档无端口字面量。