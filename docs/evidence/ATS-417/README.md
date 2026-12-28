# ATS-417 证据索引

| 日志 | 真实命令 | 实测数字 |
|---|---|---|
| `01-scenarios.log` | `node tools/ats417-probes/probe-adversarial-st.mjs` | `PROBE pass: 27 / 27`（27 项真实场景，调用真实模块/真实 `node --test`/真实 HTTP/宿主只读能力探测） |
| `02-ut.log` | `node --test tests/ats417-adversarial.test.mjs` | `# pass 12` / `# fail 0` |
| `03-st.log` | `node tools/ats417-probes/probe-adversarial-st.mjs --st` | ST 汇总 27/27、RTM 覆盖 27/27、`PROBE pass: 27 / 27` |
| `04-mutation.log` | `node --test tests/ats417-mutation.test.mjs` | `# pass 11` / `# fail 0`（M0 基线 + M1–M10 注入负控红绿成对） |
| `05-release-guard.log` | `node tools/ats417-probes/no-auto-release.mjs` 与 `--inject` | `POSITIVE_EXIT 0`、`INJECT_EXIT 1` |

每个日志头含 commit 锚点、`node --version` 与 `process.platform`。

## 如实边界

- `releaseAllowed: true` 仅为人工评审输入；`POST /api/adversarial-st/release` 恒 403
  `ADVERSARIAL_ST_RELEASE_FORBIDDEN`，本泳道不执行自动发布。
- 未执行真实浏览器 ST；未验证真实 Docker/VM 隔离执行（宿主 Docker 守护进程未运行，
  `wsl.exe` 被安全策略禁止）；未用真实外部模型服务或网络。
- ATS-415 隔离策略模块与 W7 ATS-409/416 模块不在本 worktree 基线；对应场景以本树内
  真实等价守卫模块、真实 `node --test` 套件与宿主只读能力探测作为 observed 来源。
- ATS-205 真只读场景在 Windows `chmod 0444` 权限不强制时记为 `blocked` 并扣留
  WAL 竞争重试结论，绝不声称已验证真只读强制行为。
