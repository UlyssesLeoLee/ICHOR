# ATS-413 证据（W3 波次2 泳道M：Prompt 注入、证据脱敏、敏感数据出站拦截）

- 分支：`agent/w3/egress-guard`｜设计锚点：`73268bd`（docs/61，先于实现提交）｜实现锚点：`c9ec6ba`
- 设计文档：`docs/61-ATS413-EGRESS-GUARD.md`（威胁模型 + INJ/MIN/RED/GATE 机读规则表）
- 波次1 探针结论（`PROBE.md`，泳道F）**原文未改**；其两观察缺口本轮修复后重跑转 PASS（见 06 日志）。

## 日志清单

| 日志 | 内容 | 结果 |
|---|---|---|
| `01-probe-egress.log` | 波次1 探针（泳道F，锚点 02514c3） | 12 PASS / 0 FAIL / 2 OBSERVATION（历史原文） |
| `02-node-test-ats413-gate-ut.log` | 闸门修订 UT：二进制保真（B01…B03）、撤销回读/重启/伪造快照/冷视图 fail-closed（S01…S07） | 10/10 通过 |
| `03-node-test-ats413-guard-ut.log` | 守卫 UT：来源闸门、结构化隔离、注入载荷族、审计/载荷最小化、脱敏与反绕过、规则表机读性 | 22/22 通过 |
| `04-node-test-ats413-bridge-it.log` | 真实 Bridge IT（freePort + ATS_DATA_DIR + ATS_PORT）：二进制 preview 摘要=原始字节、preview→confirm→check、撤销即 403、**重启后仍 403**、注入正文不进审计、字节变化 SCOPE_MISMATCH | 8/8 通过 |
| `05-node-test-ats413-mutation.log` | 变异负控（源码副本锚点替换，CRLF 归一化）：M1 摘要失配 / M2 撤销重放 / M3 注入来源外发 / M4a 零宽绕过 / M4b 密钥残留 / M5 正文泄漏——每个都断言真实模块拒绝、变异副本放行 | mutants red: 6/6 |
| `06-probe-egress-rerun.log` | 波次1 探针重跑（同一脚本，未改） | **14 PASS / 0 FAIL / 0 UNVERIFIED / 0 OBSERVATION**（#13 二进制保真、#14 旧快照两缺口转 PASS） |
| `07-probe-guard.log` | 守卫探针（新增 probe-guard.mjs，含 2 个内联负控） | 7/7 PASS |
| `08-regression-security.log` | ATS-402/213 安全面回归（9 个测试文件，ATS402/ATS213_REAL_CREDENTIAL_STORE=1，真实 Windows Credential Manager） | 160 通过 / 0 失败 / **1 环境跳过** |
| `09-regression-ai-adapter.log` | ATS-403 适配层单元回归（受闸门修订影响面） | 82/82 通过 |
| `10-wbs-copy-verify.log` | 更新器副本自验：两遍字节一致、与 218/605 任意顺序字节一致、总览派生一致、行回读、缺日志拒绝写、终态不降级、真实 WBS 未写、wbs_common 合并回归 | 全部 OK |

## 两缺口修复证明

1. **二进制保真（PROBE #13）**：`readScopedInput` 按原始字节读 Buffer 并哈希（`server/security/egress-gate.mjs`），
   `bytes` 为真实文件大小，`encoding` 标明 utf8 预览是否无损。证明：02 日志 UT-413-B01…B03、
   04 日志 IT-413-001/006、06 日志 #13 转 PASS；负控 M1（改回 utf8 路径摘要失配必须出现）变红。
2. **闸门回读（PROBE #14）**：`createEgressConsentStore` 新增同步当前视图 `current(id)`
   （读写刷新 + 创建时急切预热），`authorizeEgress` 判定前回读当前记录：撤销即刻失效、
   重启后仍失效、伪造快照字段无效、记录已删拒绝、冷视图 fail-closed（`EGRESS_CONSENT_UNVERIFIED`）。
   证明：02 日志 UT-413-S01…S06、04 日志 IT-413-003/004（真实 Bridge 重启）、06 日志 #14 转 PASS；
   负控 M2（去掉回读撤销快照必须放行）变红。兼容性：无 `current()` 的最小 store 保持旧行为（UT-413-S06、UT-GATE-010 回归通过）。

## 边界（如实声明，不得宣称超出）

1. **真实服务商端到端未验证**：本轮全部实测在本地 harness / 回环真实 Bridge 上完成，**未发外网**
   （任务纪律禁止真实外网调用）。真实密钥 + 真实服务商的出站链路（ST-032 口径）仍 PENDING，
   沿 ATS-402/403 已声明边界。
2. **不做内容级语义注入检测**：拦截依赖确定性的来源判定（INJ-001）与范围绑定（INJ-003），
   不识别「这段话是不是注入」。**过了闸门≠内容安全**（沿 PROBE.md 结论）。
3. **不做请求速率限制**（探针缺口 6，本轮设计决策不实施）。
4. **审计无外部防篡改**：与授权同存 `state.json`，同机高权限可改写（ATS-402 已声明，维持）。
5. **二进制内容的出站传输编码**：本轮保证摘要与原始字节一致；`content` 仍是 utf8 文本预览
   （二进制有损），真正的二进制传输属 ATS-403 适配层边界，未验证。
6. **回归的 1 项环境跳过**：`ATS213-REDACT-IT-001` 需要示例工程的 node_modules
   （仓库无 node_modules，`D:/ICHOR` 路径本机不存在）——ATS-213 的既有环境边界，与本轮改动无关；
   跳过不等于通过，如实记录。
7. **macOS/Linux 凭据后端未实测**（沿 ATS-402 边界，本轮未触碰该面）。

## 复现命令

```bash
# UT + IT + 负控（零依赖，node:test）
node --test tests/ats413-gate.test.mjs tests/ats413-guard.test.mjs tests/ats413-mutation.test.mjs
node --test tests/ats413-bridge-it.test.mjs

# 探针（本地 harness，不发外网）
node tools/ats413-probes/probe-egress.mjs
node tools/ats413-probes/probe-guard.mjs

# 回归（真实凭据库口径）
ATS402_REAL_CREDENTIAL_STORE=1 ATS213_REAL_CREDENTIAL_STORE=1 node --test tests/security.test.mjs tests/security-credentials.test.mjs tests/security-gate.test.mjs tests/security-api.test.mjs tests/credential-redaction-api.test.mjs tests/credential-reference-api.test.mjs tests/credential-reference-boundaries.test.mjs tests/credential-status-api.test.mjs tests/credential-status.test.mjs
node --test tests/ai-adapter.test.mjs

# WBS 更新器（只在副本上自验；真实工作簿由集成方写入）
python tools/update_wbs_ats413.py --xlsx .wbs-copy.xlsx
python tools/test_wbs_common.py
```