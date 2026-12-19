# 52-ATS604-MOBILE-EVIDENCE.md ｜ 移动端证据归档与统一结果模型设计书

- 任务：ATS-604（W3 波次1 泳道F，P1，5 人日，UT/IT）
- 前置：ATS-603（Android Runner 已交付）；证据底座 ATS-209/218（`server/evidence/{store,manifest,dedup,retention}.mjs`，**只读，禁改**）
- 口径来源：`docs/25-MOBILE-APP-TESTING.md` §6（证据归档）、`docs/27-EVIDENCE-MANIFEST.md`
- 交付物：新模块 `server/evidence/mobile-archive.mjs` + `tests/ats604-*.test.mjs` + 本设计书

## 1. 问题

ATS-603 的 Android Runner 已经把截图（`screenshots/*.png`）、日志（`logs/*.log`）、
录屏（`videos/*.mp4`）与视图层级树写进证据根，但：

1. 移动端产物没有进入**统一 Evidence manifest** 的归档适配层——谁把「设备产出的
   字节」变成「带 SHA-256、可校验、可去重的归档」没有代码落点；
2. 移动端 Run/Test/Attempt 与 Web/Tauri 的记录**不能一起查询**：没有跨引擎的
   统一证据视图，也没有一份把三个引擎的证据都列进去的清单。

本任务交付**适配层**，不改既有 evidence 文件：归档、清单、去重、校验全部
**复用** ATS-209/218 的只读接口（`buildManifest`/`collectEvidence`/`verifyEvidence`/
`storeBlob`/`linkToBlob`/`indexRunEvidence`）。扩展查询走新模块。

## 2. 归档（archiveMobileEvidence）

输入：`{ run, folder, artifacts, storeDir?, index? }`。

- `artifacts[]`：`{ kind, name, data | source, testUid?, attempt?, stepIndex? }`
  - `kind` 闭集：`screenshot | video | log | hierarchy`（docs/25 §6 的四类）。
    **层级树是一等证据**，不是可选附件：它与截图走完全相同的归档路径。
  - `data`：Buffer/string（合成夹具、设备回传字节）；`source`：已落盘的设备
    证据文件绝对路径（复制进 run 文件夹）。二选一，缺失即拒绝。
  - `name` 消毒：拒绝路径分隔符、`..`、控制字符；落点固定为
    `mobile/<kind>/<name>`，无扩展名时按 kind 补默认（.png/.mp4/.log/.xml）。
- **摘要由宿主计算**（FR-015）：调用方给的 `sha256` 一律不被信任，归档时复算。
- 元数据侧车 `mobile/archive.json`：逐文件 `{kind, file, testUid, attempt, stepIndex,
  sha256}`——把证据绑定到 Test/Attempt。侧车本身也是证据文件，进 manifest。
- 写完全部文件后 `buildManifest(run, folder)` → 原子写 `manifest.json`
  （先临时名再 rename）。manifest 的生成/校验/截断规则全部沿用 ATS-209。
- 可选去重：给 `storeDir` 则逐条 `storeBlob` + `linkToBlob`（内容寻址、硬链接，
  复用前校验既有 blob）；给 `index` 则 `indexRunEvidence` 记录去重索引。

错误码闭集：`MOBILE_ARCHIVE_RUN_INVALID` / `MOBILE_ARCHIVE_KIND_INVALID` /
`MOBILE_ARCHIVE_NAME_INVALID` / `MOBILE_ARCHIVE_DATA_MISSING` /
`MOBILE_EVIDENCE_DIGEST_INVALID`。

## 3. 跨引擎统一查询（unifiedEvidenceQuery / unifiedEvidenceManifest）

- `unifiedEvidenceQuery({ runs, folderOf })`：对每条 Run 记录（Web=playwright、
  Tauri=playwright+`surface:'tauri'`、移动端=runner `android`/`mobile`）给出
  `{ runId, engine, surface, status, attempts, summary, evidence:{count,totalBytes,
  files:[{file,size,sha256}]}, verified, issues }`。
  - `engine` 归类：runner ∈ {android, mobile, maestro} → `mobile`；其余原样
    （缺省 playwright）。`surface` 缺省 `web`。**不丢任何引擎的记录**。
  - `attempts` 直接取 Run 记录的统一模型（ATS-208），三引擎同一形状。
  - `verified/issues` 来自只读 `verifyEvidence`：篡改/缺失指名文件。
- `assertUnifiedCoverage(result, runs)`：覆盖性校验（负控落点）——
  `RUN_MISSING` / `MOBILE_RUN_MISSING` / `EVIDENCE_FILE_MISSING` / `DIGEST_INVALID`。
  联合查询丢掉移动端记录、或条目缺 SHA-256，必须在这里变红。
- `unifiedEvidenceManifest({ runs, folderOf })`：**同一份证据清单**：
  `entries[] = {runId, engine, surface, file, size, sha256}`（按 runId/file 排序），
  `count/totalBytes/setDigest`（`evidenceSetDigest` 同口径，file 以 `<runId>/<file>`
  限定）。任何条目 SHA-256 缺失/失配 → 抛 `MOBILE_EVIDENCE_DIGEST_INVALID`，
  绝不产出一份「看起来完整」的清单。

## 4. 边界（必须写明）

1. 不改 `server/evidence/` 既有文件、不改 `server/index.mjs`/`core.mjs`；本模块
   是库，Bridge 路由接线属后续任务。
2. 夹具为**合成字节**（真实 PNG 头/ XML 层级树/文本日志/二进制录屏替身），
   不依赖真机；真实设备链路已由 ATS-603 在另一台机器实测。
3. manifest 未签名（ATS-209 口径）：检测的是「与归档时清单不一致」，不宣称
   WORM/防篡改等级。硬链接放大单点篡改的影响面，校验逐文件指名。
4. 大文件（>50MB）与超量条目（>400）沿用 ATS-209 的限制与截断失败规则。

## 5. 测试设计（tests/ats604-*）

- UT（`ats604-archive.test.mjs`）：四类归档落点与 manifest SHA-256；层级树一等
  公民（侧车绑定 Attempt）；kind 闭集；名字消毒；宿主复算摘要（调用方摘要不被
  信任）；source 文件归档；去重（同字节一 blob、硬链接、索引双副本）；manifest
  确定性；无 storeDir 仍可校验。
- IT（`ats604-unified-it.test.mjs`）：临时数据目录里 Web/Tauri/移动端三条 Run
  全链路——归档 → `verifyEvidence` 全绿 → 联合查询三引擎齐全（attempts 同形状）
  → 统一清单（全部条目带 SHA-256、setDigest 稳定）→ 篡改移动端截图只红该 run
  → 保留策略清理后 Run 记录仍在查询中（元数据不丢）。
- 负控（`ats604-negative.test.mjs`）：SHA-256 缺失/失配必红；篡改 blob 可检出；
  联合查询丢移动端记录必红；丢证据条目必红；未知 kind / 路径穿越名字必拒；
  未变异对照全绿。

## 6. 状态口径

全部 UT/IT/负控实测通过（合成夹具，不依赖真机）→ 建议「已完成」。真实设备上的
端到端归档（真机截图/录屏进本适配层）未在本机实测——本机无设备，如实记录为
边界，不宣称通过。