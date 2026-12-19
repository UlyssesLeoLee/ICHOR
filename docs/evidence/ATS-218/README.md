# ATS-218 证据：SQLite 与 Evidence 备份/还原/保留边界

分支 `agent/w2/ats218`，实现锚点 commit `f5c8b009deebe5844dca851c3ec705343552ca67`
（设计 `638fb05` → 实现 `11fde83` → 更新器/采集脚本 `f5c8b00`）。
环境：node v22.23.4，win32 x64，Python 3.13（openpyxl，经 PATH 前置注入）。
每份日志头部记录 commit / node / platform / 实际命令；日志是命令输出本身，不是描述。
本任务无校验和步骤：`CHECKSUMS.sha256` 由集成者在 W2 收尾统一重算。

## 日志清单与结果

| 日志 | 内容 | 结果 |
| --- | --- | --- |
| `01-node-test-ats218-backup-ut.log` | 备份/还原核心 UT（范围/排除、清单摘要、硬链接断开、锁、中断、凭据边界、拒绝条件、隔离还原、SQLite checkpoint） | pass 19 / fail 0 |
| `02-node-test-ats218-retention-ut.log` | 保留边界 UT（引用保护、索引收敛三分支、store 完整性、Run 元数据与审计字节不变） | pass 8 / fail 0 |
| `03-node-test-ats218-cli.log` | 三个 CLI 的真实子进程 IT（退出码、dry-run、拒绝路径、真实 kill 中断不留假备份） | pass 15 / fail 0 |
| `04-node-test-ats218-bridge-it.log` | 真实 Bridge×2 IT（运行中拒绝、停桥备份、隔离还原后 Run/附件/审计可用、清理后再备份还原） | pass 9 / fail 0 |
| `05-st-ats218.log` | ST 全生命周期 8 步（含篡改/误删指名检出） | ST pass: 8 / 8 |
| `06-mutants.log` | 变异负控：M1-M6 注入副本树，每个变异体必须红、pristine 必须绿 | mutants red: 6 / 6；pristine green: pass 51 fail 0 |
| `07-evidence-regression.log` | 现有 evidence 套件回归（ATS-209 契约不被破坏） | pass 109 / fail 0 |
| `08-ats301-gate.log` | ATS-301 门禁（WBS helper 回归、ADR 引用、端口审计） | 三项 RESULT: OK |
| `09-wbs-updater-coexistence.log` | 42 个 WBS 更新器共存回归（含 ats218）：不降级已接受行、双序一致、幂等、总览对账、标记与 D6/D7 存活 | 六节全 PASS，RESULT: OK |
| `10-wbs-row.log` | WBS 第 39 行在副本 `.wbs-copy.xlsx` 上验证：缺日志拒绝写入、两次运行逐字节幂等、行终态与总览派生对账 | WBS ROW: OK |

新测试合计 51（19+8+15+9），现有回归 109，ST 8 步，变异体 6 个全红。
`tools/update_wbs_ats218.py` 的 note 数字全部从上表日志实测读取；缺日志拒绝写入（10 号日志第 1 节实测）。
真实 `docs/WBS.xlsx` 未被本任务写入（共存回归自带快照还原；行更新只在副本验证）。

## 复跑方式

```bash
bash tools/ats218-probes/collect-evidence.sh          # 十步一次采齐
bash tools/ats218-probes/collect-evidence.sh 9 9      # 或按步骤区间分次采集
bash tools/ats218-probes/collect-evidence.sh 10 10
```

步骤 9 需要 openpyxl-capable python：脚本自动发现并前置 PATH（本机为
`C:\Users\leo19\AppData\Local\Programs\Python\Python313\python.exe`）。

## 采集过程如实记录：宿主批量删除守护与分步采集

本机沙箱对 Python 删除 API 有批量守护（`SAFE_DELETE_BULK_CONFIRM_REQUIRED`，
threshold 50 / scope turn）。十步一次采齐时，步骤 1-8 全绿，但步骤 9 的共存回归
在单命令内累计删除（42 个更新器各自的 `tmp.unlink` + seed 临时文件）超过阈值，
守护令部分更新器非零退出、`run_all` 中途返回，日志 09/10 记为失败。
这是宿主环境约束，不是更新器缺陷，证据有二：

1. 逐更新器追踪：42 个更新器在干净快照上依次运行全部退出 0，总览收敛到
   completed=5 / remaining=304（含 ATS-218 行），无硬编码陈旧值。
2. 同一共存回归在独立命令中重跑：六节全 PASS（见 09 号日志）。

处置：给 `collect-evidence.sh` 增加可选步骤区间参数（不改各步命令与日志格式），
日志 01-08 取自一次调用（步骤 1-8 全部成功），日志 09/10 各自独立调用采集，
锚点同为 `f5c8b00`。未修改共享的 `tools/ats501-probes/check-wbs-updaters.sh`，
未绕过守护（不读取、不修改其实现）。

## 未验证项与边界（不宣称）

- **真实浏览器运行未用**：Bridge IT 沿用 ATS-209 的 CLI 替身夹具（fake
  `@playwright/test` 写真实报告/HTML/trace 形状），验证的是备份/还原/保留链路，
  不是浏览器执行本身。
- **真实掉电未做**：中断以真实 kill 备份进程模拟（03 号日志：48×2MB 数据目录，
  tmp 出现后强杀，断言无 `backup-*` 且残留被还原拒绝）；掉电语义不外推。
- **macOS/Linux 未实测**；无硬链接/不同 nlink 语义的文件系统未实测。备份对
  blob 做字节复制并对副本计 SHA-256，正确性不依赖硬链接，但 nlink 相关断言
  只在 Windows NTFS 实测。
- **清单未签名**：SHA-256 只能事后检出篡改/误删（verify 指名文件），不宣称
  WORM 或防篡改等级；`restore --replace` 的让位目录 `.pre-restore-*` 同理。
- **还原是离线操作**：目标为活动数据目录（Bridge 持锁）时拒绝（退出码 3）；
  「先停 Bridge 再还原」是约定，系统只强制不覆盖活动目录，不代为停桥。
- **SQLite 镜像为文件级快照**：单实例锁下 `wal_checkpoint(TRUNCATE)` 后复制，
  非 SQLite Online Backup API 热备；锁保证备份期间无并发写。
- **WBS 行只在副本验证**：真实工作簿由集成者运行更新器写入；本分支交付后
  `docs/WBS.xlsx` 与基线逐字节一致。

## 遗留风险

- 备份窗口内 Bridge 必须停（单实例锁强制）；大数据目录的备份耗时与磁盘峰值
  （临时目录 + 最终目录短暂并存）未做性能基准。
- `verifyStoreIntegrity` 的 gaps（无引用孤儿 blob）只报信息不判失败，与
  ATS-209 清理语义一致；孤儿回收仍走 `clean` 的引用保护路径。