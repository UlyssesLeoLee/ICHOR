# 84 · 统一 Mock 测试框架与契约体系

- 框架契约：`ai-test-mock-framework/v1`
- 审计契约：`ai-test-mock-audit/v1`
- 实现目录：`tests/mocks/` · 审计门禁：`tools/mock-framework-probe.mjs`
- 证据目录：`docs/evidence/MOCK-FRAMEWORK/`

## 1 · 为什么要统一

此前各测试文件各自定义 `stubAdapter`、`fakeFetch`、`stubProvider` 等局部替身，带来三类问题：响应形状与真实边界脱节、负控覆盖靠各文件自觉、无法审计 mock 资产与复用情况。本框架把「替身」升级为带**契约、调用历史、严格期望、标准故障目录与隔离夹具**的一等测试基础设施，并接入项目自测与 ATS-301 门禁。

## 2 · 模块与职责

| 文件 | 职责 |
|---|---|
| `tests/mocks/contract.mjs` | 10 个外部边界契约的最小字段校验器（`validateMockContract` / `assertMockContract` / `examplePayload`），拒绝未知边界、非对象、缺字段、错误类型、占位符与 `*` 通配 |
| `tests/mocks/faults.mjs` | 9 类标准故障（`offline`、`timeout`、`rateLimited`、`unauthorized`、`forbidden`、`serverError`、`malformedJson`、`challengeExpired`、`diskFull`）与 `applyFault` 归一化 |
| `tests/mocks/factory.mjs` | `createMockClock`、`createMockFetch`、`createMockStore`、`createMockAdapter`、`createMockProvider`、`MockRegistry`、`withMocks` |
| `tests/mocks/fixtures.mjs` | `createTempWorkspace`、`createProjectFixture`、`createEvidenceFixture`、`withFixture`，自动清理并复算 SHA-256 |
| `tests/mocks/index.mjs` | 唯一推荐入口，统一导出上述能力 |

### 2.1 边界契约目录

`oidc-jwks`、`oidc-id-token`、`ai-chat-completion`、`s3-multipart`、`runner-enrollment`、`adapter-capability`、`playwright-cli-list`、`evidence-manifest`、`mock-clock`、`mock-store`。

契约校验只保证**结构最小集**，不证明密码学有效性或真实外部服务可达；`examplePayload` 的正控样例仅用于结构自检，真实签名用例须在测试中生成真实密钥（见 `tests/mock-boundary-integration.test.mjs` 的 RSA/Ed25519 构造）。

## 3 · 使用范式

```js
import { createMockFetch, createMockClock, faults, assertMockContract, withMocks } from './mocks/index.mjs';

await withMocks({ clock: createMockClock(), jwks: createMockFetch({
  routes: [{ name: 'jwks', url: 'https://idp.mock.invalid/.well-known/jwks.json',
             respond: { keys: [/* 真实生成的公钥 JWK */] } }],
}) }, async (reg) => {
  const keys = await reg.get('jwks')('https://idp.mock.invalid/.well-known/jwks.json')
    .then(async (r) => (await r.json()));
  assertMockContract('oidc-jwks', { keys });
  reg.assertExpectations();
});
```

- `createMockFetch()` 返回**可直接注入的可调用 `fetch` 函数**，同时挂载 `.route()`、`.calls`、`.assertCalled()`、`.assertUnconsumed()`、`.reset()`；严格模式下未匹配请求抛 `MOCK_UNMATCHED_REQUEST`，避免测试静默打到真实网络。
- `createMockStore().asMap()` 暴露底层 `Map`，直接注入 `createNodeRegistry({ now: clock.now, store, challenges, seenNonces })` 等接受可注入存储的产品核心；`snapshot()` / `restore()` / `transaction()` 提供回滚。
- `createMockAdapter()` 直接复用 `server/adapters/contract.mjs` 的 `capability` 与契约版本，产出满足 `assertAdapter` / `negotiate` / `requireCapability` 的替身，避免协商语义漂移。
- `createMockProvider()` 记录每次 `complete()` 调用并可注入 `Error`，用于模型降级与重试路径。

## 4 · 与测试体系的集成

1. **单元与负控**：`tests/mock-framework.test.mjs` 覆盖框架自身 15 组正控/负控（契约校验、路由、序列耗尽、故障、事务回滚、注册表隔离、夹具边界）。
2. **真实边界联动**：`tests/mock-boundary-integration.test.mjs` 用统一 mock 驱动真实 `server/remote-runner/enrollment.mjs`（挑战注册、重放拒绝、时钟推进后离线回收）与 `server/control-plane/oidc.mjs`（JWKS 契约守卫 + RS256 验签/过期/篡改拒绝）。
3. **自测清单**：`tools/self-test/generate.mjs` 将 `tests/mocks/*.mjs` 登记为独立 `mock` 类别；`tools/self-test/run.mjs` 对每个资产执行 `node tools/mock-framework-probe.mjs --file=<path>` 做导出与契约版本校验。
4. **ATS-301 门禁**：`tools/ats301-probes/check-ats301-gate.sh` 第 4 步运行完整审计，产出 `docs/evidence/MOCK-FRAMEWORK/mock-audit.json` 与 `mock-audit.md`，覆盖资产清单、10 项契约正负控、故障目录、真实 import 复用率与 `.quality` 双登记覆盖。

## 5 · 诚实边界与迁移策略

- **Mock 永不构成 ST 证据**：`FIXTURE_BOUNDARY.stAcceptanceEligible === false`；真实浏览器 PASS/FAIL 与 CLI 对账仍由 `docs/31-REAL-BROWSER-FIXTURE.md` 定义的独立工程与真实探针承担，物理断网/同 LAN 他机/外部 IdP/S3 等仍按 `docs/evidence/ATS-114/EXTERNAL-ST-RUNBOOK.md` 实测或按所有者风险豁免记录。
- **如实统计复用**：审计只统计真实 `import './mocks/...'` 的测试文件，不把存量自建 stub 虚报为统一框架消费；存量测试保持可运行，新测试与新负控优先使用本框架。
- **确定性**：审计证据不含墙钟时间戳，纳入 `CHECKSUMS.sha256` 校验；新增 `tests/mocks/` 或新测试文件须同步 `tools/quality-specs.json`、`.quality/docs/` 与 `.quality/test-design/` 双登记，并运行 `tools/sync_quality_registrations.py`。
