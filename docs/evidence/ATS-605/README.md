# ATS-605 ｜ 移动端能力矩阵与环境依赖声明 ｜ 证据

本目录是 ATS-605 的实测证据。每份日志头部写明它所描述的树
（`tree:` / `branch:` / `when:`）与 node/platform，可核对到对应提交。

- W2 探针输入：`PROBE.md` 与 `01-probe-environment.log`（**不改动**，锚点 49c96a0）。
- 实现：`server/adapters/mobile-capability.mjs`（设计书 `docs/51-ATS605-CAPABILITY-MATRIX.md`）。

## 测到了什么

| 项 | 数量 | 证据 |
|---|---|---|
| UT（矩阵完整性/声明与实测一致/注入环境） | 12 例（UT-ATS605-001..012） | `02-node-test-ats605-ut.log` |
| IT（本机真实只读探测） | 6 例（IT-ATS605-001..006） | `03-node-test-ats605-it.log` |
| 负控（变异必须变红 + 未变异对照全绿） | 10/10 变红，对照绿 | `04-negative-controls-ats605.log` |
| 定向回归（601/602/603 + evidence/218） | 339 通过 / 0 失败 / 11 跳过 | `05-regression-ats605.log` |
| 更新器副本自验（两遍 + 共存） | 见 `06-wbs-updater-ats605.log` | 同上 |

回归中的 11 个跳过全部是**无设备自跳过**（android-runner-it / android-bridge-it
写明原因）——跳过不是通过。

## 本机结论（诚实声明，即交付内容）

本机（win32 x64，node v22.23.4）五个执行目标 **android-emulator / android-real /
ios-sim / ios-real / remote-farm 全部 unverified**，逐项原因与复现步骤在矩阵
`dependencies[].evidence` 与 `reproduction` 字段中机读给出，与 W2 探针一致。

## 边界（必须写明）

1. **verified 仅指环境依赖实测在位**，不证明执行能力；矩阵 `executionProven`
   恒为 false，执行证明永远属于 ATS-603 的 IT。
2. 不可只读实测的依赖（Apple 签名、devicectl、CoreDevice 隧道、ATS-502 部署、
   会话租约）一律 `present:false` 并注明「无法在本机只读实测」，不臆断在位。
3. 校验器检查的是**矩阵内部一致性**（verified 必须有实测 present 支撑、依赖
   声明齐全、未验证必有原因与复现）。信任锚点是 `buildCapabilityMatrix` 默认
   现测本机、不接受手工 status；一份连 `present:true` 都伪造的矩阵不在本模块
   的防御范围内（与证据清单未签名同一口径，不宣称防篡改）。
4. 本任务不实施任何执行能力、不触碰 `server/evidence/**` 与非 mobile 适配器。
5. 不产校验和日志（CHECKSUMS 由集成者统一重算）。

## 复现

```bash
node --test tests/ats605-capability.test.mjs     # UT
node --test tests/ats605-environment.test.mjs    # IT（本机实测）
node --test tests/ats605-negative.test.mjs       # 负控
```