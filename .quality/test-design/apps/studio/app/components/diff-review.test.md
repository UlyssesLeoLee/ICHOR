# Test Design: `apps/studio/app/components/diff-review`

Source: `apps/studio/app/components/diff-review/columns.mjs`, `apps/studio/app/components/diff-review/DiffReviewPanel.tsx`
Source-SHA256: `columns.mjs` = `1c785b32e4332ea289965d55cbca8c3a033be10ce0d545b85fa30e87685f74bf`; `DiffReviewPanel.tsx` = `e2059e714fc9b304c17246e7aec6e440fc0a8947f988b57bd72c17846e51b465`
Design authority: `apps/studio/app/components/diff-review/README.md` §4

## Test Strategy

`columns.mjs` 是纯 ES module，`node --test` 直接导入；组件以源码静态断言检查
「无采纳控件/无请求/无写文件/ARIA 与模型导入」；负控在 `os.tmpdir()` 复制模块、组件与
UT 后逐项注入 M1–M10，要求未变异树全绿、每个变异树指定编号断言变红。

## Test Cases

| Case ID | Input / Setup | Expected Outcome | Test Location |
|---|---|---|---|
| UT-407-V01 | 导入 `columns.mjs` 与源码扫描 | 契约版本正确、无 React/fs/网络/DOM 依赖 | `tests/ats407-view.test.mjs` |
| UT-407-V02 | 含 context/del/add 的 review 夹具 | 左右等长、语义与行号准确、单元格含 path/hunk、原 review 不变 | 同上 |
| UT-407-V03 | 多 hunk review | 跨 hunk 分隔行左右对齐 | 同上 |
| UT-407-V04 | 缺省/合法 selectedPath | 默认首文件、`selectFile` 精确匹配与文件切换 | 同上 |
| UT-407-V05 | `..`/绝对路径/反斜杠/未列出/非字符串 | 抛 `DIFF_REVIEW_VIEW_PATH_INVALID` | 同上 |
| UT-407-V06 | review/file/hunk 级引用与影响测试（含重复） | 去重保留来源、不混入未选中文件、空时显示诚实文案、路径脱敏 | 同上 |
| UT-407-V07 | 任意 review | banner 恒为默认不采纳、`adoptionControls:false` | 同上 |
| UT-407-V08 | 视图去除 digest 后独立复算 | 与 `node:crypto` SHA-256 一致、键序无关、内容敏感 | 同上 |
| UT-407-V09 | 扫描 `DiffReviewPanel.tsx` 与 `package.json` | 模型导入、ARIA、无采纳控件、无请求/写文件、lucide-react 已声明 | 同上 |
| UT-407-V10 | 投影对象 | 冻结只读 | 同上 |
| NC-407 | M1–M10 临时副本注入缺陷 | 10/10 绿/红成对，未变异树全绿 | `tests/ats407-view-mutation.test.mjs` |

## Boundary & Failure Cases

- 源码扫描与纯模型 UT 不证明浏览器行为；真实浏览器 ST、屏幕阅读器与对比度实测由集成者负责。
- 负控只改 `os.tmpdir()` 副本，不改工作树；每个变异必须让**指定编号**断言失败，无关失败不算通过。
