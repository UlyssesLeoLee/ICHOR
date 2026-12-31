# ATS-415 证据索引（ai-isolation-policy/v1）

| 日志 | 真实命令 | 实测结果 |
|---|---|---|
| `01-probe.log` | `node tools/ats415-probes/probe-isolation.mjs` | `PROBE pass: 8 / 8` |
| `02-ut.log` | `node --test tests/ats415-isolation.test.mjs` | `# pass 9` |
| `03-it.log` | `node --test tests/ats415-isolation-it.test.mjs` | `# pass 4` |
| `04-mutation.log` | `node --test tests/ats415-mutation.test.mjs` | `# pass 10`（M1–M10 红绿成对） |
| `05-static-guard.log` | `node tools/ats415-probes/no-local-exec.mjs && node tools/ats415-probes/no-local-exec.mjs --inject` | `POSITIVE_EXIT 0` / `INJECT_EXIT 1` |

宿主事实（如实记录）：Docker CLI 29.9.2 存在但守护进程未运行（`npipe:////./pipe/dockerDesktopLinuxEngine` 不可达）；`wsl.exe` 被宿主安全策略黑名单阻断，不可调用。所有探针与测试均只读记录 `daemonUnavailable` / `wslBlockedByPolicy`，未启动 Docker、未调用 `wsl.exe`。真实 Docker/VM 容器执行**未验证**；隔离执行闭环由 `os.tmpdir()` 注入 runner 的真实受控命令完成。

外部授权环境实测（GitHub Actions `ubuntu-latest`，run `52921773790`）：

| 产物 | 真实命令 | 实测结果 |
|---|---|---|
| `docker-external-linux.json` | `node tools/ats415-probes/docker-external-probe.mjs` | `PASS 8/8`；真实 Docker 29.4.2 守护进程、拉取 `alpine:3.20`、`--network=none --read-only --cap-drop=ALL --security-opt=no-new-privileges` 容器执行 `CapEff=0000000000000000`、bypass/force-local 恒 403、未验证能力仍 block |
| `negative-control-docker-external.json` | 同上（本机无守护进程） | `FAIL 4/8`，不误报 PASS |

边界：该证据只覆盖授权 Linux Runner 的真实 Docker，不覆盖 Windows npipe `dockerDesktopLinuxEngine`、`wsl.exe` 阻断或真实外部 IdP/S3/生产多租户；对应工作流 `.github/workflows/ats415-docker-external.yml`。

设计权威：`docs/70-ATS415-ISOLATION-POLICY.md`。
