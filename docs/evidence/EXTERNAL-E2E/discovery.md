# 本机外部项目端到端测试只读发现清单

- 契约：`ai-external-e2e-catalog/v1` · 目录册 SHA-256：`58b0a53b0672c5002d6c12062ec0ad1695dea44e2a5324d3ef4a84b74403eea7`
- 扫描根：`F:/`、`C:/Users/leo19/Documents`、`C:/Users/leo19/WorkBuddy`
- 纳管真实独立项目：**12**，可执行 E2E 用例：**511**，排除副本/快照/无 E2E 目录：**57**
- 框架分布：other-e2e=44 · playwright=215 · pytest=226 · rust-cargo=9 · shell=17
- 诚实边界：READ-ONLY 元数据登记；未执行任何外部项目代码，未修改任何外部文件；executionStatus=NOT_EXECUTED，readOnly=true，evidenceEligible=false，realNameSignatures=0。

## 纳管项目明细

| 项目 | 根目录 | 框架 | E2E 用例 | 原生 Playwright 根 | 配置数 | 扫描文件数 |
|---|---|---|---:|---|---:|---:|
| AAD | `F:/AAD` | playwright | 63 | 否 | 5 | 6276 |
| DOKIPON | `F:/DOKIPON` | playwright | 16 | 否 | 11 | 2413 |
| GemArc | `F:/GemArc` | pytest | 1 | 否 | 4 | 819 |
| GMZX | `F:/GMZX` | pytest | 1 | 否 | 1 | 205 |
| hermes-agent | `F:/hermes/hermes-agent` | playwright | 361 | 否 | 50 | 32930 |
| IM1.0 | `F:/IM1.0` | rust-cargo | 2 | 否 | 2 | 706 |
| MNEMOSYNE | `F:/MNEMOSYNE` | rust-cargo | 2 | 否 | 0 | 271 |
| PANTHEON | `F:/PANTHEON` | playwright | 3 | 否 | 2 | 67 |
| PITHOS | `F:/PITHOS` | rust-cargo | 1 | 否 | 0 | 134 |
| RustGameServer | `F:/RustGameServer` | playwright | 7 | 否 | 9 | 2137 |
| StarBackend | `F:/StarBackend` | playwright | 53 | 否 | 7 | 22553 |
| XINGTIAN | `F:/XINGTIAN` | playwright | 1 | 否 | 3 | 594 |

## 容器目录重定向（只扫真实项目根）

| 容器目录 | 真实项目根 | 说明 |
|---|---|---|
| `F:/hermes` | `F:/hermes/hermes-agent` | container directory; scan real project roots only |

## 排除明细（副本 / 工作树 / 历史快照 / 无 E2E）

| 目录 | 分类 | 候选数 | 原因 |
|---|---|---:|---|
| `F:/pime-gate` | snapshot | 0 | historical gate snapshots (m1..m5); not an independent project |
| `F:/2022.3.62t2` | primary | 0 | no executable E2E files |
| `F:/3to2Font` | primary | 0 | no executable E2E files |
| `F:/AI运维` | primary | 0 | no executable E2E files |
| `F:/Ada-wiki` | primary | 0 | no executable E2E files |
| `F:/CATEST` | primary | 0 | no executable E2E files |
| `F:/CATs-wiki` | primary | 0 | no executable E2E files |
| `F:/GMZX-worktrees` | primary | 0 | no executable E2E files |
| `F:/GemArcWork` | primary | 0 | no executable E2E files |
| `F:/GitGit-wiki` | primary | 0 | no executable E2E files |
| `F:/IM1.0-wiki` | primary | 0 | no executable E2E files |
| `F:/MAGOS` | primary | 0 | no executable E2E files |
| `F:/MMK` | primary | 0 | no executable E2E files |
| `F:/PITHOS-DB` | primary | 0 | no executable E2E files |
| `F:/PROSOPON` | primary | 0 | no executable E2E files |
| `F:/Physis-wiki` | primary | 0 | no executable E2E files |
| `F:/PixelFont` | primary | 0 | no executable E2E files |
| `F:/ROPE` | primary | 0 | no executable E2E files |
| `F:/ROPE_CSbk` | primary | 0 | no executable E2E files |
| `F:/RProject2021` | primary | 0 | no executable E2E files |
| `F:/RustGameServer.wiki` | primary | 0 | no executable E2E files |
| `F:/SecurityFabric` | primary | 0 | no executable E2E files |
| `F:/SecurityFabric - 副本` | copy | 0 | excluded duplicate: copy |
| `F:/Star-wiki` | primary | 0 | no executable E2E files |
| `F:/V` | primary | 0 | no executable E2E files |
| `F:/Win11ProBK` | primary | 0 | no executable E2E files |
| `F:/XINGTIAN_next_poc` | snapshot | 0 | excluded duplicate: snapshot |
| `F:/XINGTIAN_poc` | primary | 0 | no executable E2E files |
| `F:/XINGTIAN_wt` | worktree | 0 | excluded duplicate: worktree |
| `F:/ai-cli` | primary | 0 | no executable E2E files |
| `F:/f` | primary | 0 | no executable E2E files |
| `F:/hermescachescratchhlchrome` | primary | 0 | no executable E2E files |
| `F:/hermescachescratchhlchrome2` | primary | 0 | no executable E2E files |
| `F:/hermescachescratchhlchrome3` | primary | 0 | no executable E2E files |
| `F:/hermescachescratchhlchrome4` | primary | 0 | no executable E2E files |
| `F:/im1-app-tools` | primary | 0 | no executable E2E files |
| `F:/im1-review-tmp` | snapshot | 1 | excluded duplicate: snapshot |
| `F:/ima.copilot` | primary | 0 | no executable E2E files |
| `F:/magos-directory` | primary | 0 | no executable E2E files |
| `F:/pithos-403-probe` | primary | 0 | no executable E2E files |
| `F:/pithos403-probe` | primary | 0 | no executable E2E files |
| `F:/q4-dev-target` | primary | 0 | no executable E2E files |
| `F:/q4-p5-bench` | primary | 0 | no executable E2E files |
| `F:/q4-p5-bench-2g` | primary | 0 | no executable E2E files |
| `F:/q4-p5-bench-sm` | primary | 0 | no executable E2E files |
| `F:/q4-p5-smoke-new` | primary | 0 | no executable E2E files |
| `F:/v2rayN-windows-64` | primary | 0 | no executable E2E files |
| `F:/微信web开发者工具` | primary | 0 | no executable E2E files |
| `C:/Users/leo19/Documents/Codex` | primary | 0 | no executable E2E files |
| `C:/Users/leo19/Documents/V` | primary | 0 | no executable E2E files |
| `C:/Users/leo19/WorkBuddy/2026-12-19-15-27-44` | primary | 0 | no executable E2E files |
| `C:/Users/leo19/WorkBuddy/2026-12-19-22-59-05` | primary | 0 | no executable E2E files |
| `C:/Users/leo19/WorkBuddy/2026-12-29-11-29-17` | primary | 0 | no executable E2E files |
| `C:/Users/leo19/WorkBuddy/2027-01-01-01-07-01` | primary | 0 | no executable E2E files |
| `C:/Users/leo19/WorkBuddy/2027-01-01-01-51-01` | primary | 0 | no executable E2E files |
| `C:/Users/leo19/WorkBuddy/Claw` | primary | 0 | no executable E2E files |
| `C:/Users/leo19/WorkBuddy/spaces` | primary | 0 | no executable E2E files |
