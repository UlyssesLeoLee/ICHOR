# Test Design: `docs/63-ATS313-WORKBENCH-IA.md`

Source: `docs/63-ATS313-WORKBENCH-IA.md`

Source-SHA256: `73f452c822f7bf64b718469601390a32659b5d742d911cde0d33efc4f4f1185a`

## Test Strategy

设计文档 §6/§7 定义 UT-313-01..07、VT-313-01/02 与 NC-313 负控矩阵。
模型测试用 `node --test` 直接导入纯 JS 模块；视图接线用源码扫描断言
DOM 标记与模型绑定；负控脚本在临时副本上注入缺陷，要求未变异树全绿、
每个变异树指定断言变红。

## Test Cases

| Case ID | Input / Setup | Expected Outcome | Test Location |
|---|---|---|---|
| UT-313-01 | 读取 `NAV_SECTIONS` | 三分区七条目、标签互异、tab 唯一 | `tests/ats313-ia.test.mjs` |
| UT-313-02 | 空查询 / 命中查询 / 无命中查询 | 全量 / 正确 matched / 导航提示 | 同上 |
| UT-313-03 | 工作台条目数组 + 查询 | 命中数与 total 独立、可逐条对账 | 同上 |
| UT-313-04 | 搜索词表 vs ATS-111 四态标签 | 不相交；`no-match` ≠「暂无内容」 | 同上 |
| UT-313-05 | 四态 panelKind + 查询 | 搜索注解为 `null`，不覆盖四态 | 同上 |
| UT-313-06 | 打乱顺序 / 隐藏区 | 焦点一致性谓词必须拒绝 | 同上 |
| UT-313-07 | 七条目目的地 / 切 tab 快照 | 无死路；上下文键保留 | 同上 |
| VT-313-01 | 扫描 `page.tsx` | 搜索常驻、分组标记、结果摘要绑定模型 | `tests/ats313-view.test.mjs` |
| NC-313 | 注入 M1..M7 / V1..V2 | 每个变异至少一条指定测试变红 | `tests/ats313-mutation.mjs` |

## Boundary & Failure Cases

- 真实浏览器 ST 与静态导出构建不改由本设计声称通过；无 `node_modules`，
  集成者收口阶段补跑。
- 测试读取的是源码与纯模型，不等于屏幕阅读器实测。
