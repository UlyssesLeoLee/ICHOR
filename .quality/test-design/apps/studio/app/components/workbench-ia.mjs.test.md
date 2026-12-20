# Test Design: `apps/studio/app/components/workbench-ia.mjs`

Source: `apps/studio/app/components/workbench-ia.mjs`

Source-SHA256: `7b441e23aa33389011ea8fa2b01e145159878fadde81d26d871aa79f6bc5fed4`

## Test Strategy

模型是纯 ES 模块，`node --test` 直接导入；视图接线用源码扫描
（`ATS313_VIEW_PATH` 可指向副本）；负控脚本对副本注入 M1..M7 / V1..V2，
要求未变异树全绿、每个变异树指定断言变红。

## Test Cases

| Case ID | Input / Setup | Expected Outcome | Test Location |
|---|---|---|---|
| UT-313-01 | `NAV_SECTIONS` | 三分区七入口，标签互异，tab 唯一 | `tests/ats313-ia.test.mjs` |
| UT-313-02 | 空/命中/无命中查询 | 全量、大小写不敏感、无命中仍暴露分区 | 同上 |
| UT-313-03 | 两个 run 条目 + 查询 | total 与 matched 独立，可逐条对账 | 同上 |
| UT-313-04 | 搜索词表 vs 四态标签 | 不相交；`no-match` ≠「暂无内容」 | 同上 |
| UT-313-05 | 四态 + 空数据 + 查询 | 注解为 `null`，四态优先 | 同上 |
| UT-313-06 | 隐藏区、倒序序列 | 焦点谓词必须拒绝 | 同上 |
| UT-313-07 | 七入口目的地、切 tab 快照 | 无死路、上下文键不变 | 同上 |
| VT-313-01a-f | 扫描 `page.tsx` | 模型导入、分区标记、搜索常驻、结果摘要、四态面板、三处列表过滤 | `tests/ats313-view.test.mjs` |
| NC-313 | 注入缺陷 | 10/10 绿/红成对 | `tests/ats313-mutation.mjs` |

## Boundary & Failure Cases

- 源码扫描不证明浏览器行为；真实 Chromium ST 未验证，见 `docs/63` §8。
- 负控只改临时副本，不改工作树；每个变异必须让**指定编号**的断言失败，
  无关失败不算通过。
