# 本机外部项目端到端测试只读发现清单（GitHub 归属交集）

- 契约：`ai-external-e2e-catalog/v1` · 目录册 SHA-256：`cd6dca7530bf4d813cb499ecc4d7f1c49551195b9d43a42e5ab95620154457b8`
- GitHub 归属白名单：`docs/evidence/EXTERNAL-E2E/github-repos.json` · 账号 `UlyssesLeoLee` · 可访问仓库 **96** · SHA-256 `d84f8997f6fa0c146693a5b172aab26d201c0b8f0981a7d7e4c306675a5e4eb8`
- 扫描根：`F:/`、`C:/Users/leo19/Documents`、`C:/Users/leo19/WorkBuddy`
- 纳管真实独立项目：**10**，可执行 E2E 用例：**97**，排除副本/快照/无 E2E/非本人 GitHub 目录：**61**（其中非本人 GitHub 归属 **43**）
- 框架分布：other-e2e=17 · playwright=53 · pytest=10 · rust-cargo=6 · shell=11
- 诚实边界：READ-ONLY 元数据登记；仅纳入 GitHub 授权仓库与本机 git origin 精确交集的项目；未执行任何外部项目代码，未修改任何外部文件；executionStatus=NOT_EXECUTED，readOnly=true，evidenceEligible=false，realNameSignatures=0。

## 纳管项目明细（GitHub ∩ 本机）

| 项目 | GitHub 仓库 | 根目录 | 框架 | E2E 用例 | 原生 Playwright 根 | 配置数 | 扫描文件数 |
|---|---|---|---|---:|---|---:|---:|
| AAD | [UlyssesLeoLee/AAD](https://github.com/UlyssesLeoLee/AAD) | `F:/AAD` | playwright | 63 | 否 | 5 | 6326 |
| DOKIPON | [SayAtelier/DOKIPON](https://github.com/SayAtelier/DOKIPON) | `F:/DOKIPON` | playwright | 16 | 否 | 11 | 2413 |
| GemArc | [UlyssesLeoLee/GemArc](https://github.com/UlyssesLeoLee/GemArc) | `F:/GemArc` | pytest | 1 | 否 | 4 | 819 |
| GMZX | [UlyssesLeoLee/GMZX](https://github.com/UlyssesLeoLee/GMZX) | `F:/GMZX` | pytest | 1 | 否 | 1 | 205 |
| IM1.0 | [UlyssesLeoLee/IM1.0](https://github.com/UlyssesLeoLee/IM1.0) | `F:/IM1.0` | rust-cargo | 2 | 否 | 2 | 706 |
| MNEMOSYNE | [UlyssesLeoLee/mnemosyne](https://github.com/UlyssesLeoLee/mnemosyne) | `F:/MNEMOSYNE` | rust-cargo | 2 | 否 | 0 | 275 |
| PANTHEON | [UlyssesLeoLee/PANTHEON](https://github.com/UlyssesLeoLee/PANTHEON) | `F:/PANTHEON` | playwright | 3 | 否 | 2 | 67 |
| PITHOS | [UlyssesLeoLee/PITHOS](https://github.com/UlyssesLeoLee/PITHOS) | `F:/PITHOS` | rust-cargo | 1 | 否 | 0 | 134 |
| RustGameServer | [UlyssesLeoLee/RustGameServer](https://github.com/UlyssesLeoLee/RustGameServer) | `F:/RustGameServer` | playwright | 7 | 否 | 9 | 2137 |
| XINGTIAN | [UlyssesLeoLee/XINGTIAN](https://github.com/UlyssesLeoLee/XINGTIAN) | `F:/XINGTIAN` | playwright | 1 | 否 | 3 | 598 |

## 排除明细（副本 / 工作树 / 历史快照 / 无 E2E / 非本人 GitHub 归属）

| 目录 | 分类 | 候选数 | origin | 原因 |
|---|---|---:|---|---|
| `F:/hermes` | snapshot | 0 | — | third-party container (NousResearch/hermes-agent); not owned by GitHub account UlyssesLeoLee |
| `F:/pime-gate` | snapshot | 0 | — | historical gate snapshots (m1..m5); not an independent project |
| `F:/2022.3.62t2` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `F:/3to2Font` | primary | 0 | `https://github.com/UlyssesLeoLee/3to2Font.git` | no executable E2E files |
| `F:/AI运维` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `F:/Ada-wiki` | primary | 0 | `git@github.com:UlyssesLeoLee/Ada.wiki.git` | not in owner GitHub allowlist (origin=git@github.com:UlyssesLeoLee/Ada.wiki.git) |
| `F:/CATEST` | primary | 0 | `https://github.com/UlyssesLeoLee/CATEST.git` | no executable E2E files |
| `F:/CATs-wiki` | primary | 0 | `https://github.com/UlyssesLeoLee/CATs.wiki.git` | not in owner GitHub allowlist (origin=https://github.com/UlyssesLeoLee/CATs.wiki.git) |
| `F:/GMZX-worktrees` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `F:/GemArcWork` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `F:/GitGit-wiki` | primary | 0 | `git@github.com:UlyssesLeoLee/GitGit.wiki.git` | not in owner GitHub allowlist (origin=git@github.com:UlyssesLeoLee/GitGit.wiki.git) |
| `F:/IM1.0-wiki` | primary | 0 | `https://github.com/UlyssesLeoLee/IM1.0.wiki.git` | not in owner GitHub allowlist (origin=https://github.com/UlyssesLeoLee/IM1.0.wiki.git) |
| `F:/InduPlatform` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `F:/MAGOS` | primary | 0 | `https://github.com/UlyssesLeoLee/MAGOS.git` | no executable E2E files |
| `F:/MMK` | primary | 0 | `https://github.com/UlyssesLeoLee/mmk.git` | no executable E2E files |
| `F:/PITHOS-DB` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `F:/PROSOPON` | primary | 0 | `https://github.com/UlyssesLeoLee/PROSOPON.git` | no executable E2E files |
| `F:/Physis-wiki` | primary | 0 | `https://github.com/UlyssesLeoLee/Physis.wiki.git` | not in owner GitHub allowlist (origin=https://github.com/UlyssesLeoLee/Physis.wiki.git) |
| `F:/PixelFont` | primary | 0 | `https://github.com/UlyssesLeoLee/PixelFont.git` | no executable E2E files |
| `F:/ROPE` | primary | 0 | `git@github.com:UlyssesLeoLee/ROPE.git` | no executable E2E files |
| `F:/ROPE_CSbk` | primary | 0 | `https://github.com/UlyssesLeoLee/ROPE_CS.git` | no executable E2E files |
| `F:/RProject2021` | primary | 0 | `git@github.com:UlyssesLeoLee/RopeUnity2021.git` | no executable E2E files |
| `F:/RustGameServer.wiki` | primary | 0 | `git@github.com:UlyssesLeoLee/RustGameServer.wiki.git` | not in owner GitHub allowlist (origin=git@github.com:UlyssesLeoLee/RustGameServer.wiki.git) |
| `F:/SecurityFabric` | primary | 0 | `https://github.com/UlyssesLeoLee/SecurityFabric.git` | no executable E2E files |
| `F:/SecurityFabric - 副本` | copy | 0 | `https://github.com/UlyssesLeoLee/SecurityFabric.git` | excluded duplicate: copy |
| `F:/Star-wiki` | primary | 0 | `git@github.com:UlyssesLeoLee/Star.wiki.git` | not in owner GitHub allowlist (origin=git@github.com:UlyssesLeoLee/Star.wiki.git) |
| `F:/StarBackend` | primary | 53 | — | not in owner GitHub allowlist (origin=none) |
| `F:/V` | primary | 0 | `https://github.com/UlyssesLeoLee/V.git` | no executable E2E files |
| `F:/Win11ProBK` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `F:/XINGTIAN_next_poc` | snapshot | 0 | — | excluded duplicate: snapshot |
| `F:/XINGTIAN_poc` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `F:/XINGTIAN_wt` | worktree | 3 | — | excluded duplicate: worktree |
| `F:/ai-cli` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `F:/f` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `F:/hermescachescratchhlchrome` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `F:/hermescachescratchhlchrome2` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `F:/hermescachescratchhlchrome3` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `F:/hermescachescratchhlchrome4` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `F:/im1-app-tools` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `F:/im1-review-tmp` | snapshot | 1 | — | excluded duplicate: snapshot |
| `F:/ima.copilot` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `F:/magos-directory` | primary | 0 | `https://github.com/UlyssesLeoLee/magos-directory` | no executable E2E files |
| `F:/pithos-403-probe` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `F:/pithos403-probe` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `F:/q4-dev-target` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `F:/q4-p5-bench` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `F:/q4-p5-bench-2g` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `F:/q4-p5-bench-sm` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `F:/q4-p5-smoke-new` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `F:/v2rayN-windows-64` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `F:/微信web开发者工具` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `C:/Users/leo19/Documents/Codex` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `C:/Users/leo19/Documents/V` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `C:/Users/leo19/WorkBuddy/2026-12-19-15-27-44` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `C:/Users/leo19/WorkBuddy/2026-12-19-22-59-05` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `C:/Users/leo19/WorkBuddy/2026-12-29-11-29-17` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `C:/Users/leo19/WorkBuddy/2027-01-01-01-07-01` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `C:/Users/leo19/WorkBuddy/2027-01-01-01-51-01` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `C:/Users/leo19/WorkBuddy/2027-01-01-02-19-25` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `C:/Users/leo19/WorkBuddy/Claw` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
| `C:/Users/leo19/WorkBuddy/spaces` | primary | 0 | — | not in owner GitHub allowlist (origin=none) |
