# ATS-218 SQLite 与 Evidence 备份/还原/保留边界

- 任务：ATS-218（S2 / P0，4 人日，负责人 QA，验证 IT/ST）
- 依赖：ATS-206（状态迁移 CLI：备份/回滚模式）、ATS-209（证据清单/去重/保留清理）、ATS-213（凭据只含引用）
- 完成定义（`docs/WBS.xlsx`「开发WBS」第 39 行）：**备份恢复记录/附件引用均可用；删除不破坏审计摘要**
- 数据设计依据：`docs/06-DATA-DESIGN.md` §4（证据与 Manifest）、§5（state.json 为真相、SQLite 为镜像）；`docs/27-EVIDENCE-MANIFEST.md`（清单与去重的诚实边界）
- 状态：`DESIGNED` → 本轮实现

## 1. 现状与缺口

| 环节 | 现状（ATS-206/209/213 之后） | 本任务交付 |
|---|---|---|
| 备份 | ATS-206 只在迁移前备份 `state.json` 与 `metadata.db` 两个文件（`.bak`），不覆盖 Evidence blob、保留台账与凭据引用索引；无整目录清单 | 单实例锁下的**整数据目录一致快照**：`state.json` + SQLite 镜像 + Evidence blob + 保留台账 + 凭据引用索引，清单逐文件带 SHA-256 |
| 还原 | 无还原工具；迁移回滚只恢复两个 `.bak` 文件 | 先 dry-run 校验全部摘要再落盘；可还原到**隔离目录**；拒绝部分/歧义备份；拒绝覆盖活动数据目录 |
| 中断语义 | 迁移有 journal，但整目录备份没有「半成品不可用」的保证 | 先写临时目录、清单最后写、**原子 rename 是提交点**；被中断的备份不是可用备份 |
| 保留边界 | ATS-209 清理只按硬链接计数（`nlink<=1`）修剪 store；去重索引（`state.evidenceIndex`）不随清理收敛；store blob 自身无篡改校验 | 引用感知的修剪（被存活 Run 引用的 blob 不得静默删除）、到期去重引用的收敛、store 完整性校验（篡改/误删**指名文件**） |

**不改动的既有契约**：`server/core.mjs`、`server/index.mjs` 只读复用（锁、`writeFileDurably`、`sha256OfFile` 等）；ATS-209 的 `cleanExpiredEvidence` 函数签名与行为逐字保留（现有 76 例 UT/CLI 与 33 例 IT/工作台测试必须保持全绿）；`tools/evidence_retention.mjs` 的既有命令、退出码与输出行保留，只做**增量扩展**。

## 2. 备份范围与排除

备份的输入是一个数据目录（`--data-dir`，默认 `$ATS_DATA_DIR` 或 `~/.ai-test-studio`），输出是 `--out` 目录下的一个独立备份目录：

```
<out>/backup-<UTC时间戳>-<短随机>/
  backup-manifest.json        # 备份清单（最后写，见 §4）
  data/
    state.json                # 真相：Run 记录、项目、去重索引、环境档案（档案里只有凭据引用）
    metadata.db               # SQLite 镜像（WAL 已 checkpoint 的单文件一致快照）
    credentials.json          # 凭据引用索引（若存在；只含引用，见 §6）
    evidence-retention-journal.jsonl   # 保留台账（若存在）
    runs/<runId>/...          # 全部 Run 文件夹：证据 blob、manifest.json、events.jsonl、stdout.log、evidence-cleaned.json
    evidence-store/aa/bb/<digest>      # 内容寻址 store（按字节复制，断开硬链接）
```

**排除**（并在设计中写明理由）：

- `bridge.lock`：锁是进程状态，不是数据；还原一个锁文件会把死进程的锁带进新目录。
- `metadata.db-wal` / `metadata.db-shm`：checkpoint 之后的 WAL 残留不属于一致快照（ATS-207 的规则：陈旧 WAL 不得回放）。
- `*.tmp`、`state.json.bak`、`*.migration-journal.json` 等迁移/写入中间产物：它们不是已提交的数据。
- 符号链接/junction：**不跟随**。链接不是证据（ATS-209 同一规则），跟随它会把数据目录之外的文件拉进备份。被跳过的链接记入清单 `skippedLinks`，还原时如实报告。

**硬链接必须断开**：store blob 与 Run 文件共享 inode；若备份也用硬链接，对活动数据的任何原位改写都会穿透到「备份」。备份一律 `copyFileSync` 按字节复制，并对**副本**重算 SHA-256（与 `storeBlob` 同一规则：副本的摘要才是清单里的摘要）。

## 3. 一致快照与原子提交

实现分两层：核心逻辑在**新文件** `server/evidence/backup.mjs`（可 UT），CLI 是薄壳 `tools/backup_state.mjs` / `tools/restore_state.mjs`（可 IT/ST）。

`createBackup({dataDir, outDir, now, onBeforeCommit})` 的顺序：

1. `acquireBridgeLock(lockPath(dataDir))`（复用 core，`waitMs=0`）：有活 Bridge 持有即抛 `BRIDGE_ALREADY_RUNNING`，CLI 退出码 3。**单实例锁是快照一致性的前提**——没有并发写者，`state.json`、镜像与 Run 文件夹才属于同一时刻。
2. 读 `state.json`：缺失 → 拒绝（没有可备份的状态）；损坏 → 拒绝并指名文件（不把损坏状态备份成「可用备份」）。
3. 凭据边界检查（§6）：引用索引里出现明文字段 → 拒绝，错误信息只含条目 id，不含值。
4. SQLite checkpoint：`openDatabase(metadata.db, {migrate:false})` → `PRAGMA wal_checkpoint(TRUNCATE)` → 关闭，然后复制单文件。Node 无 `node:sqlite` 且存在非空 `-wal` 时**拒绝**（无法保证一致快照）；无 `-wal` 时按字节复制。镜像缺失不是错误（镜像是派生数据，可由 `state.json` 重建），清单记 `sqlite.present=false`。
5. 复制到 `<out>/.backup-tmp-<pid>-<uuid>/data/...`：逐文件复制并对副本计 SHA-256。
6. 写 `backup-manifest.json` 到临时目录（**清单最后写**：清单存在即「文件已全部就位」）。
7. `onBeforeCommit` 钩子（仅测试注入缺陷用，生产路径为空）。
8. `verifyBridgeLock` 复核仍持有锁；丢锁 → 中止并清理临时目录（快照期间出现了新持有者，快照不再可信）。
9. **原子 rename**：`.backup-tmp-*` → `backup-<时间戳>-<短随机>`。rename 是提交点；之前任何一步失败/被杀，只留下 `.backup-tmp-*`，而它**不是可用备份**（§5 的解析器显式拒绝）。
10. `finally` 释放锁；失败路径删除临时目录。

**中断不留可用假备份**：UT 用 `onBeforeCommit` 抛错模拟提交前崩溃；IT 用真实子进程在复制中途被杀（大数据目录拉开时间窗），断言输出目录里没有任何 `backup-*` 提交目录，且还原工具拒绝残留的 `.backup-tmp-*`。

## 4. 备份清单格式

```json
{
  "version": 1,
  "tool": "ats218-backup",
  "createdAt": "<ISO>",
  "complete": true,
  "source": { "stateSchema": 1, "runs": 2, "projects": 1 },
  "sqlite": { "present": true, "checkpointed": true, "schemaVersion": 2 },
  "files": [ { "path": "state.json", "size": 1234, "sha256": "<64hex>" } ],
  "skippedLinks": [ "runs/<id>/lnk" ]
}
```

- `files` 覆盖 `data/` 下**每一个**文件；还原时多一个少一个都拒绝（§5）。
- 清单只含路径、大小、摘要——**不含任何文件内容**，因此凭据引用索引的内容不会进入清单（§6）。
- `complete:true` 由「清单最后写 + 原子 rename」共同保证；解析器仍显式检查该字段，`complete` 不为 true 的清单一律拒绝。

## 5. 还原：dry-run 先行、隔离目录、拒绝条件

`restoreBackup({backupDir, targetDir, dryRun, replace})`：

1. **解析备份目录**（`resolveBackupDir`）：
   - 路径直接含 `backup-manifest.json` → 用它；
   - 路径是 `.backup-tmp-*` → 拒绝（被中断的备份）；
   - 路径是父目录：恰有 1 个已提交备份 → 用它；0 个 → 拒绝（若只有 `.backup-tmp-*` 残留，明说「只有被中断的备份」）；**≥2 个 → 拒绝（歧义）**，列出候选名，要求操作者显式指定。
2. **校验**（`verifyBackup`，dry-run 与真实还原都先跑这一步）：
   - 清单可读、`version` 已知、`complete===true`、`files` 非空且含 `state.json`；
   - 每个条目路径必须是 `data/` 内的安全相对路径（拒绝绝对路径、盘符、`..` 逃逸——恶意清单不得让还原读写备份之外）；
   - 逐文件：存在、大小一致、SHA-256 一致；`data/` 里**多出**清单未列的文件 → 拒绝；
   - `state.json` 可解析为 schema-1；
   - 对备份内每个存在的 Run 文件夹跑 `verifyEvidence`：必须 verified（被保留策略清理过的 Run 按 ATS-209 语义视为可用）；Run 记录带 artifacts 但文件夹整体缺失 → 拒绝。
   - 任何问题 → **拒绝并指名文件**（`missing`/`changed`/`extra`/`unsafe-path`/`state`/`evidence`），目标目录一个字节都不写。
3. **目标检查**：
   - `readBridgeLock(lockPath(targetDir))` 有活持有者 → 拒绝（退出码 3）：**绝不覆盖活动数据目录**；
   - 目标与备份互为子路径 → 拒绝（自我覆盖）；
   - 目标存在且非空：无 `--replace` → 拒绝；有 `--replace` → 旧目录**整体改名**让位到 `<target>.pre-restore-<时间戳>`（不删除任何旧数据），随后才落盘。
4. **dry-run**：到此为止，打印计划（文件数/字节数/Run 数/目标/是否 replace），退出 0，不写任何字节。
5. **落盘**：复制到 `<target>.restore-tmp-<pid>-<uuid>` → （`--replace` 时先把旧目录改名让位）→ 原子 rename 到目标。rename 失败时把让位的旧目录改名回来。落盘后复读目标 `state.json` 确认可用。

**还原后可用的定义**（IT/ST 断言）：隔离目录上启动真实 Bridge 后，Run 记录（status/summary/events/attempts）可读、`GET /api/runs/:id/evidence` verified、附件下载字节与归档 SHA-256 一致、`events.jsonl` 审计流完整。

## 6. 凭据边界：只含引用

- 备份包含 `credentials.json`（引用索引：`{id,name,provider,target,createdAt,updatedAt,fingerprint}`，ATS-213 契约里**没有** `secret` 字段）与 `state.json` 里的环境档案（变量值只可能是普通值或 `{credentialRef}`/`cred:<id>` 引用，ATS-212/213 已在写入时把关）。
- 备份前**复核**引用索引：任何条目携带 `secret`/`value`/`password`/`plaintext` 字段 → 拒绝备份，错误只指名条目 id。这是 fail-closed：宁可拒绝，也不把明文装进备份。
- 系统凭据库（Windows Credential Manager 等）里的**秘密本体不在备份范围**：备份的是引用，恢复到另一台机器后引用仍在、状态面按 ATS-213 如实报「未配置/取不到」，而不是假装有密钥。
- **日志脱敏**：备份/还原/保留工具的输出与清单只含路径、大小、摘要、计数；不打印任何被备份文件的内容。UT 负控：注入带明文的引用索引，断言拒绝且该明文字符串不出现在 stdout/stderr/清单的任何位置。

## 7. 保留边界扩展（增量，不重写 ATS-209）

`server/evidence/retention.mjs` 追加导出（既有导出逐字不动）：

1. `liveEvidenceReferences(runs, folderOf, expiredIds)`：存活（未到期）Run 的证据引用集合 `digest → [{runId,file}]`，取自 Run 记录的 artifacts 与文件夹 manifest 的并集。
2. `pruneStoreProtected(storeDir, referenced)`：在 `pruneStore` 的 `isReferenced` 钩子上加引用保护——**被存活 Run 引用的 blob，即使 `nlink==1`（文件系统不支持硬链接、或副本是独立文件）也不得删除**，并在结果里**指名**被保护的 blob 与引用者（不是静默跳过）。到期 Run 的引用不算保护：到期清理的本意就是删它的证据（ATS-209 CLI-EVD-011 的契约保留）。
3. `pruneEvidenceIndex(index, expiredIds)`：纯函数，收敛去重引用——
   - 权威副本与全部 duplicates 都到期 → 删除该条目；
   - 权威副本到期但仍有存活 duplicate → 把第一个存活副本**提升**为权威（存活 Run 的引用必须活着）；
   - 权威存活 → 只剔除到期的 duplicates。
   返回新索引与 `{removed, promoted}` 报告；**不触碰 Run 记录**。
4. `verifyStoreIntegrity(storeDir, references)`：
   - **篡改**：对 store 里每个 blob 重算 SHA-256 与其文件名（内容地址）比对，不一致 → `tampered`，指名 blob 路径与期望/实际摘要；
   - **误删**：被引用的 digest 在 store 无 blob，且其引用副本在 Run 文件夹也缺失 → `missing`，指名期望的 blob 路径与引用者；
   - 引用副本仍在 Run 文件夹的 store 缺口 → `gaps`（信息项，不判失败：证据仍可用，store 可重建——硬链接语义下删 store 链接本就不删 Run 副本）。

`tools/evidence_retention.mjs` 的扩展（既有命令/退出码/输出行保留）：

- `clean`：清理后改为调用 `pruneStoreProtected`（引用保护），再调用 `pruneEvidenceIndex`；索引**确有变化**时才用 `writeFileDurably` 原子写回 `state.json`（只改 `evidenceIndex` 字段，Run 记录逐字保留）；台账追加一条 `kind:'retention-boundary'` 汇总（removedDigests/promoted/protectedBlobs）。新增输出行：`store: protected N referenced blob(s)`、`index: removed N expired dedup reference(s)`。dry-run 不写索引、不写台账（与 ATS-209 的 dry-run 语义一致）。
- `verify`：逐 Run 校验之后追加 store 完整性校验；`tampered`/`missing` 计入失败并指名文件，`gaps` 只报告。被保留策略清理过的文件不构成引用（沿用 `evidence-cleaned.json` 语义），因此清理后的目录 verify 仍为 0（ATS-209 E7 契约保留）。
- `journal`：识别 `kind:'retention-boundary'` 汇总行并打印。

**审计摘要不被删除破坏**：`events.jsonl`、`stdout.log`、`manifest.json`、`evidence-cleaned.json` 与 `state.json` 里的 Run 记录（status/summary/attempts/events）在清理前后逐字不变——这是 ATS-209 已有契约，本任务的索引收敛只动 `evidenceIndex`，并以「清理前后 Run 记录字节一致」的 UT 钉死。

## 8. 测试与变异负控

| 层 | 文件 | 覆盖 |
|---|---|---|
| UT | `tests/ats218-backup.test.mjs` | 快照范围/排除、清单摘要、硬链接断开、锁拒绝、中断钩子、凭据明文拒绝与脱敏、清单篡改/缺失/多余/不安全路径拒绝、歧义拒绝、dry-run 不写、隔离还原、非空目标拒绝、replace 让位、活动目录拒绝、自我覆盖拒绝 |
| UT | `tests/ats218-retention.test.mjs` | 引用保护（nlink==1 的被引用 blob 存活且被指名）、索引收敛三分支、Run 记录字节不变、store 篡改/误删/缺口三分支 |
| IT | `tests/ats218-cli.test.mjs` | 三个 CLI 的真实进程退出码与输出；备份/还原/清理/校验的拒绝路径；台账与索引落盘 |
| IT | `tests/ats218-bridge.test.mjs` | 真实 Bridge（`freePort()` + `ATS_DATA_DIR` 隔离 + spawn `server/index.mjs`，cwd=仓库根，不硬编码端口）：运行中拒绝备份/还原；停桥后备份→还原到隔离目录→**第二个真实 Bridge** 上 Run 记录/附件下载/evidence verified/审计事件可用 |
| ST | `tools/ats218-probes/st-ats218.mjs` | 全生命周期：真实 Bridge 运行→备份→还原→第二 Bridge 可用→保留清理（Run 元数据与审计摘要存活）→篡改注入被指名检出→清理后再备份/还原仍可用 |

**变异负控**（`tools/ats218-probes/probe-mutants.mjs`，在**副本树**上注入，绝不改工作树）：

| 变异体 | 注入缺陷 | 必须变红的断言 |
|---|---|---|
| M1 | `pruneStoreProtected` 去掉引用保护回调 | 被引用 blob 存活（UT/CLI） |
| M2 | `verifyBackup` 跳过 SHA-256 比对 | 篡改备份被拒绝（UT） |
| M3 | `restoreBackup` 跳过目标锁检查 | 活动目录拒绝（UT/IT） |
| M4 | `createBackup` 提交点改为非原子复制（先落最终名再写清单） | 中断不留可用备份（UT 钩子用例） |
| M5 | `verifyStoreIntegrity` 忽略篡改 | store 篡改指名检出（UT） |
| M6 | 清理顺手删 `events.jsonl`（破坏审计摘要） | Run 记录/审计文件存活（UT/CLI） |

每个变异体必须让对应测试**变红**，未变异的副本树必须**全绿**；两种结果都写入 `docs/evidence/ATS-218/06-mutants.log`。

## 9. 证据与 WBS

- `tools/ats218-probes/collect-evidence.sh`：日志头带 `git rev-parse HEAD` 锚点（参照 ATS-210 写法），**不含校验和步骤**（集成者统一重算）。
- `tools/update_wbs_ats218.py`：严格仿照 `update_wbs_ats210.py` 的 surgical patch（`x:` 前缀 sheet XML、其余 zip 成员逐字节重写）；实测数字从**已提交证据日志**读取（缺日志/缺数字拒绝写入）；幂等；总览 B8/B9/B10 用 `wbs_common.totals()` 派生；支持 `--xlsx` 指向副本（本任务只在副本上验证，绝不直接写真实工作簿）；note 不引用校验和条数。`tools/wbs_common.py` 仅在 `MARKERS` 元组末尾追加 `【ATS-218】`。
- 门禁：`tools/ats301-probes/check-ats301-gate.sh` 三项 OK；`tools/ats501-probes/check-wbs-updaters.sh` 全部更新器共存通过。

## 10. 未验证项与诚实边界

- 证据夹具沿用 ATS-209 的 **CLI 替身**（真实文件、真实摘要、真实 Bridge，但不跑真实浏览器）：本任务验证的是文件系统与备份/还原/保留的性质，不是浏览器执行；真实浏览器链路的既有覆盖见 ATS-107/213。
- 断电只以**强杀进程**模拟（与 ATS-207 同一口径），未做真实掉电。
- macOS/Linux 未实测（本机 Windows）；硬链接不可用的文件系统上，引用保护按 `nlink==1` 的保守路径工作并被 UT 覆盖，但真实 FAT/网络共享未实测。
- 清单**未签名**（与 ATS-209 同一边界）：能写备份目录的攻击者可以同时改文件与清单；本任务检测的是「备份与清单不符」，不宣称 WORM。
- 还原是离线操作：锁检查拒绝**运行中**的 Bridge，但无法阻止还原期间一个新 Bridge 恰好启动（与迁移工具同一约定，操作者须保证离线窗口）。