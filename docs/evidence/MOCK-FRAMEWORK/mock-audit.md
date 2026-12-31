# Mock 框架审计（ai-test-mock-audit/v1）

- 契约：`ai-test-mock-framework/v1` · 判定：**PASS**
- 资产：5 个 `tests/mocks/*.mjs`；边界契约：10 项（正控+负控全通过：true）
- 标准故障：9 类；统一框架复用：2/214 个测试文件
- 质量双登记：8/8；文档：docs/84-MOCK-TEST-FRAMEWORK.md

## 诚实边界

- Mock 契约与合成夹具仅用于 UT/IT 负控，不构成 ST 真实环境或真实浏览器证据。
- 复用率按真实 import 统计；旧测试仍保留其自有 stub，未虚报为统一框架消费。
