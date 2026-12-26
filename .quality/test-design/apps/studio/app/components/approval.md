# Test Design: `apps/studio/app/components/approval`

Source: `apps/studio/app/components/approval/view.mjs`, `apps/studio/app/components/approval/ApprovalPanel.tsx`
Design authority: `apps/studio/app/components/approval/README.md` §4

## Test Strategy

`view.mjs` 是纯 ES module，`node --test` 直接导入；组件以源码静态断言检查
「无采纳/合并/提交控件、无请求/写文件、ARIA 与模型导入、审批表单绑定」；
负控在 `os.tmpdir()` 复制模型、组件与 UT 后逐项注入 M1–M9（锚点匹配前统一规范化
临时副本行尾为 LF，适配 Windows `core.autocrlf=true`），要求未变异树全绿、
每个变异树指定编号断言变红。

## Verification

tests/ats408-view.test.mjs; tests/ats408-view-mutation.test.mjs

## Change Notes

设计先行登记（ATS-408 泳道 B）。实现后补齐 `Source-SHA256`。
