# ATS-604 ｜ 移动端证据归档与统一结果模型 ｜ 证据

本目录是 ATS-604 的实测证据。每份日志头部写明它所描述的树
（`tree:` / `branch:` / `when:`）与 node/platform，可核对到对应提交。

- 实现：`server/evidence/mobile-archive.mjs`（设计书 `docs/52-ATS604-MOBILE-EVIDENCE.md`）。
- 证据底座 `server/evidence/{store,manifest,dedup,retention}.mjs` **只读复用，未改动**。

## 测到了什么

| 项 | 数量 | 证据 |
|---|---|---|
| UT（归档/摘要/消毒/去重/确定性） | 12 例（UT-ATS604-001..012） | `01-node-test-ats604-ut.log` |
| IT（归档→manifest 校验→跨引擎联合查询→统一清单→篡改→保留） | 6 例（IT-ATS604-001..006） | `02-node-test-ats604-it.log` |
| 负控（SHA-256 缺失/失配、篡改 blob、丢移动端记录等必红） | 9/9 变红，对照绿 | `03-negative-controls-ats604.log` |
| 定向回归（601/602/603 + evidence/218 + 605） | 368 通过 / 0 失败 / 11 跳过 | `04-regression-ats604.log` |
| 更新器副本自验（两遍 + 共存） | 见 `05-wbs-updater-ats604.log` | 同上 |

回归中的 11 个跳过全部是**无设备自跳过**（android-runner-it / android-bridge-it
写明原因）——跳过不是通过。

## 边界（必须写明）

1. **合成夹具，不依赖真机**：截图为真实 PNG 签名字节、层级树为真实 XML、
   录屏为 mp4 box 替身、Web/Tauri 报告与 trace 为合成字节。真实设备链路由
   ATS-603 在另一台机器实测；真实浏览器链路由 ATS-107/209 实测。**本机未实测
   真机产物经本适配层的端到端归档**（本机无设备），不宣称通过。
2. manifest 未签名（ATS-209 口径）：检测「与归档时清单不一致」，不宣称 WORM；
   硬链接放大单点篡改影响面，校验逐文件指名（NEG-ATS604-003 实测）。
3. 本模块是库：Bridge 路由接线、UI 展示属后续任务；不改 `server/index.mjs`/
   `core.mjs`/既有 evidence 文件。
4. 大文件（>50MB）拒绝归档（避免产出清单覆盖不到的证据）；超量条目沿用
   ATS-209 的截断失败规则。
5. 不产校验和日志（CHECKSUMS 由集成者统一重算）。

## 复现

```bash
node --test tests/ats604-archive.test.mjs      # UT
node --test tests/ats604-unified-it.test.mjs   # IT（全链路）
node --test tests/ats604-negative.test.mjs     # 负控
```