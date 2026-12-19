# ATS-606 证据索引（README，W3 治理补写）

> W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`）。
> **全部数字摘自本目录既有日志实测输出，未新增任何测试**。

## 交付物概述

iOS 真机路径与 Maestro 兼容性边界（冻结，无 iOS 实测）：55 条 Maestro 命令逐条兼容性判定、
§8.5 表由脚本生成并与生成器输出逐字比对（71 行：3 组标题 + 55 行 + TALLY）、分组负控、
逐条实跑导入器的行为与参数保真（映射成功 4 / 进导入报告 51）。

## commit 锚点（日志实测）

- `01-environment.log`：tree `ee3098cfe282ce7a5d735839dc15837dd4c2e30b`，date 2026-11-13，node v24.19.0，
  java 21.0.5；**iOS 工具链按预期缺失**（xcrun/xcodebuild/simctl NOT FOUND）。
- 其余日志头只有 date（2026-11-13），采集树以 01 号为锚点。

## 日志索引（9 份）

| 日志 | 内容 | 实测结果 |
|---|---|---|
| `01-environment.log` | 环境声明 | tree ee3098c；iOS 工具链缺失（事实记录） |
| `02-maestro-command-inventory.log` | 命令清单（行为学） | COMPATIBILITY TABLE: OK；INVENTORY: OK (55 commands)；§8.5 块与生成块逐字一致（71 行，非手改） |
| `03-ios-driver-support.log` | iOS 实现状态（从字节码读出） | IOS DRIVER SUPPORT: OK，exit 0 |
| `03b-group-mutants.log` | 分组负控 | GROUP MUTANTS: OK（每个分组变异被捕捉、对照仍过；FAIL 行为预期负控输出） |
| `03c-action-model.log` | Maestro 动作模型（字节码） | 命令→Command 类映射实测表 |
| `04-platform-vocabulary.log` | 平台词汇（ATS-601/602） | 参数模型输出记录 |
| `05-import-report-of-every-maestro-command.log` | 逐条实跑导入器 | mapped 4 / reported 51 / total 55；measured mapped=4（must be 4）、reported=51（must be 51）均符合；**组标题解析行输出 undefined**（日志原样，见下） |
| `06-wbs-row.log` | WBS 行 | 输出记录 |
| `07-checksums.log` | 校验和清单 | RESULT: OK |

## 缺什么证据 / 未验证项（如实，复核必读）

- **无 iOS 实测**（本机 iOS 工具链缺失，01 号如实声明）：复核须核对「未验证+原因」声明，
  不得把兼容性判定读作 iOS 执行 PASS。
- 05 号「the counts §8.5 states, read out of the group headings」一行打印 `可映射 undefined / 部分可映射 undefined / 不映射 undefined`：
  组标题解析输出异常为日志原样；最终 measured 4/51 与要求一致，但复核宜核对生成器脚本的该解析步骤。
- 采集 node v24.19.0 与当前基线 v22.23.4 不同；未在当前 dev 树复跑。