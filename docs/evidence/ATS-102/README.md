# ATS-102 证据索引（README，W3 治理补写）

> 本 README 由 W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`），
> 作为复核入口。**全部数字摘自本目录既有日志实测输出，未新增任何测试**；日志缺失项如实列于文末。

## 交付物概述

锁文件、依赖清单与 Windows CI 构建门禁：`npm ci` 清洁克隆可复现安装、依赖清单与 lockfile 真比对（漂移即红）、
8 步构建门禁（`node tools/ci_build_gate.mjs`）、含空格/非 ASCII 检出路径与 CRLF/LF 行尾无关的装机摘要口径。

## commit 锚点（日志头实测）

- 最终验收：`56ea64e`（17 号日志，行尾无关摘要）；`c6b8d6b`（15 号，8 步门禁终验）。
- 过程锚点：`5a46d17`（07）、`ca2216f`（08）、`d9cffc8`（12，合并 dev 后复验）。
- 01/02 号日志头未写 commit（早期采集，repo 为清洁克隆路径）。

## 日志索引（17 份）

| 日志 | 内容/命令 | 实测结果 |
|---|---|---|
| `01-clean-clone-build-gate.log` | 清洁克隆构建门禁（早期） | tests 20 / pass 20 / fail 0；RESULT: OK |
| `02-first-run-failures-found.log` | 首轮发现的失败（整改前） | RESULT: FAILED -- build, manifest（后续已整改，见 04/07） |
| `03-lockfile-reproducibility.log` | 锁文件可重现性（npm 10.9.9，官方 registry） | 实测记录（含 06 号勘误引用） |
| `04-final-clean-clone-gate.log` | 整改后清洁克隆门禁 | tests 59 / pass 59 / fail 0；RESULT: OK |
| `05-windows-shell-path-pitfall.log` | Windows/Git-Bash PATH 形态约束 | tests 4 / pass 4 / fail 0 |
| `06-independent-verification.log` | 独立复核（全新 clone ×2） | tests 59 / pass 59 / fail 0；RESULT: OK |
| `07-final-gate-6-steps.log` | 6 步门禁终验（commit 5a46d17） | tests 59 / pass 59 / fail 0；RESULT: OK |
| `08-node22-gate-8-steps.log` | 8 步门禁（commit ca2216f） | tests 165 / pass 158 / fail 0（含 skip）；RESULT: OK |
| `09-manifest-check-autocrlf-true-false.log` | 两种 autocrlf 下清单比对 | 修复后均 OK；MISMATCH 为修复前生成器的预期对照 |
| `10-path-with-space-and-cjk.log` | 空格/CJK 路径 | 修复前 FAILED（预期对照），修复后 RESULT: OK，EXIT_CODE=0 |
| `11-manifest-tamper-regression.log` | 篡改 integrity 负控 | 篡改→MISMATCH（门禁有判别力），还原→OK |
| `12-verify-merged-dev.log` | 合并 dev 后全新克隆复验（d9cffc8） | tests 165 / pass 158 / fail 0；RESULT: OK |
| `13-manifest-drift-committed-tamper.log` | 已提交清单被篡改的克隆负控 | 篡改提交在克隆中可见并被检出 |
| `14-npm-version-and-install-digest.log` | npm 版本对装机摘要的影响 | 实测差异记录（口径依据） |
| `15-node22-gate-8-steps-final.log` | 8 步门禁终验（c6b8d6b） | tests 165 / pass 158 / fail 0；RESULT: OK |
| `16-manifest-drift-and-line-endings.log` | node v24.19.0 等环境差异 | checknode FAILED 为版本门禁预期拒绝；其余 OK |
| `17-line-ending-independent-digest.log` | CRLF/LF 双克隆摘要对照（56ea64e） | 归一化摘要须一致、原始字节须不同（负控设计） |

## 缺什么证据 / 未验证项（如实）

- 01/02/03 等早期日志头无 commit 锚点，只能以 07/08/12/15/17 的过程锚点定位树。
- 本目录证据采集于交付期（2026-11-04~05，node v22.23.4 / Windows 11）；**未在当前 dev 树复跑**，
  复核如需现势性须按日志命令复跑（涉及 `npm ci`，需网络与依赖安装，超出治理边界）。
- 16 号日志在 node v24.19.0 下采集，checknode FAILED 是版本门禁的预期行为，不是产品缺陷。