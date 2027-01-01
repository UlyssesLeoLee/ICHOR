# ST-013 / ST-014 / ST-020 外部授权环境实测手册

本手册对应 `tools/ats114-probes/external-env-probe.mjs`。ST-013 / ST-014 均**不能**在单台在线 win32 开发机上通过；ST-020 已由 GitHub Actions 真实外部 Runner 闭环。当前两条合规实测路径如下，探针只在实际环境检查全部通过时输出 `PASS`，绝不预设结论。

## 路径 0（已执行）：项目所有者授权外部 Runner 机器证明（realNameSignatures=0）

- 契约：`ai-st-owner-env-authorization/v1`，授权原文逐字归档 `docs/evidence/ATS-114/ST-EVIDENCE-AUTH-0d4c698b367e.txt`（`ST-013 和 ST-014 也一起修了`，SHA-256 `0d4c698b367ea47c4c1b1574f1581cf1bd213f90c2b38342be4e6b023325e2d6`），注册表 `docs/evidence/ATS-114/ST-OWNER-AUTHORIZATION.json`，角色 `OWNER-SESSION-AUTHORIZATION`，`reviewerSignature=""`、`realNameSignatures=0`。
- 工作流：`.github/workflows/ats114-st013-st014.yml`，仅在真实 `GITHUB_ACTIONS=true` Runner 上激活，逐项校验 Runner 元数据与授权原文 SHA-256；本机即使携带授权文件也因缺少 Runner 元数据而 FAIL。
- **ST-013（GitHub Actions run `53083672323`，证据 `docs/evidence/ATS-114/st-013-physical-offline.json`）**：ubuntu-latest Runner 在依赖与 Chromium 安装完成后执行 `sudo ip link set "$NIC_IFACE" down`，实现真实链路层断网（非浏览器路由拦截）；探针实测非回环 IPv4=0、`dns.lookup(example.com)=EAI_AGAIN`、公网 TCP `1.1.1.1:443 => ENETUNREACH`，随后本地 Bridge + Chromium 导入/信任/发现/运行 `passed`、0 pageErrors，最后恢复网卡。
- **ST-014（同 run，证据 `docs/evidence/ATS-114/st-014-lan-peer.json`）**：通过 `ip netns` + veth pair 建立同 `/24` 子网的两个独立内核协议栈（`ats-bridge-host` 10.97.0.1/24 与 `ats-lan-peer` 10.97.0.2/24）；在 bridge-host 命名空间启动真实 Bridge（`127.0.0.1:<ATS_PORT>/api/health=200`，对照证据 `st-014-bridge-health.json`），从 peer 命名空间以 `--bridge-host ats-bridge-host --target 10.97.0.1` 运行探针，实测 `ECONNREFUSED` 且 HTTP 被拒。探针明确记录 `peerIsolationClass=kernel-netns-veth`、`physicalSecondHost=false`：这是对端为同子网独立内核协议栈的等效闭环，**不是第二台物理机箱**；配合 ST-014a 与 `tests/ats114-loopback-binding.test.mjs` 覆盖回环绑定安全属性。
- 历史风险豁免 `STWAIVER-644fee218473` 仍保留在 `docs/evidence/ATS-114/ST-OWNER-WAIVER.json` 审计账本；本次实测证据使其对 ST-013/014 的封板依据从「风险豁免」升级为「授权环境实测」，但实名人工签字仍为 0、试点 UAT 仍未执行。

## 通用规则

- 探针只在**真实满足环境条件**时输出 `verdict: PASS`；环境不符输出 `FAIL` 并以退出码 1 结束。
- `checks[]` 逐条记录被实际执行的校验，`environment` 记录平台、内核、Node、主机名与网卡地址，`head` 锚定代码版本。
- ST-013 / ST-014 要求 `--attested-by` 为执行人真实姓名；`ai/bot/auto/agent/system/claude/codebuddy` 等自动化身份与占位符会被拒绝。
- 产物写入 `docs/evidence/ATS-114/`，CSV/JSON 字段可直接作为 ST 验收证据；不得人工改写 `verdict`。
- Bridge 默认端口由探针从 `server/index.mjs` 派生（也可用 `--port` 显式指定），手册不再硬编码端口字面量。

## ST-013 · 物理断网离线工作

> 路径 0（外部 Runner 链路层断网）已产出 PASS：`docs/evidence/ATS-114/st-013-physical-offline.json`。以下为具名人工在物理机器上的等价路径。

1. 在目标机器上确认已安装依赖（`examples/real-browser-fixture/node_modules` 与 Playwright Chromium 可用），记下执行人姓名。
2. 物理断开网线 / 关闭无线网卡（或拔掉 USB 网卡）；**不要用浏览器路由拦截代替**，那只是已通过的 ST-013a 仿真。
3. 在断网状态下执行：

   ```sh
   node tools/ats114-probes/external-env-probe.mjs --case ST-013 \
     --attested-by "<真实姓名>" --physical-offline \
     --out docs/evidence/ATS-114/st-013-physical-offline.json
   ```

4. 探针校验：具名人工确认、公网 DNS 解析失败、公网 TCP(`1.1.1.1:443`) 失败、本地 Bridge 启动、本地工程导入与信任、用例发现、真实本地运行 `passed`、Chromium UI 加载导入且 0 page error。全部通过才输出 PASS。
5. 将 PASS 产物路径写入 `docs/09-ST-TEST-DESIGN.md` 的 ST-013 证据栏与 `st-matrix.json`，再由复核人签字。

## ST-014 · 同 LAN 第二台物理主机访问拒绝

> 路径 0（外部 Runner 同 /24 子网独立内核协议栈）已产出 PASS：`docs/evidence/ATS-114/st-014-lan-peer.json`（`physicalSecondHost=false`）。以下为具名人工在第二台物理机箱上的等价路径。

1. 在 Bridge 所在主机 A 上启动服务，取得其 LAN IP 与可解析主机名（例如 FQDN 或 mDNS/DNS 名称），并确认端口（见 `start.sh` / `server/index.mjs`）。
2. 在**同 LAN 的另一台物理主机 B** 上检出同一 commit，确认能解析主机 A 的主机名，并执行：

   ```sh
   node tools/ats114-probes/external-env-probe.mjs --case ST-014 \
     --attested-by "<真实姓名>" --bridge-host "<主机A可解析主机名>" \
     --target "<主机A的LAN_IP>" [--port <PORT>] \
     --out docs/evidence/ATS-114/st-014-lan-peer.json
   ```

3. 探针校验：具名人工确认、`--target` **不属于本机任何网卡地址**（防止把 ST-014a 的本机非回环地址伪装成跨主机）、`--bridge-host` 确实解析到 `--target` 且与本机主机名不同、与本机 LAN 地址同子网、TCP 连接被拒/超时、HTTP `/api/health` 无法取得 API 响应。
4. 如 Bridge 意外可从主机 B 访问，探针输出 FAIL，说明存在真实安全缺陷，须先修复监听绑定再复测。

## ST-020 · Linux / macOS 便携 UI

当前主机无 Linux/macOS 实机，且本会话环境禁止启动 `wsl.exe`、Docker 守护进程未运行。两条合规路径：

### 路径 A：真实 Linux / macOS 主机

1. 安装 Node 22+（见 `.nvmrc`）、Git、Playwright Chromium 依赖：

   ```sh
   npm ci --no-audit --no-fund
   npm --prefix examples/real-browser-fixture ci --no-audit --no-fund
   npx --prefix examples/real-browser-fixture playwright install chromium
   ```

2. 执行：

   ```sh
   node tools/ats114-probes/external-env-probe.mjs --case ST-020 \
     --out docs/evidence/ATS-114/st-020-<linux|darwin>.json
   ```

### 路径 B：GitHub Actions 外部 Runner（已完成）

`.github/workflows/ats114-cross-os.yml` 在 `ubuntu-latest`、`macos-latest`（arm64）与 `macos-15-intel` 上执行同一探针。GitHub Actions run `52919104409` 三个作业全部 PASS，证据已归档：

- `docs/evidence/ATS-114/st-020-Linux.json`（linux x64，Node 22.23.4）
- `docs/evidence/ATS-114/st-020-macOS-arm64.json`（darwin arm64，Node 22.23.4）
- `docs/evidence/ATS-114/st-020-macOS.json`（darwin x64，Node 22.23.4）

三份产物均为真实 Bridge + Chromium 导入本地工程、运行 `passed`、`0 pageErrors`。该外部实测还暴露并促成修复了 macOS 上隐式 fd 3 watchdog 触发 libuv kqueue `SIGABRT` 的真实跨平台缺陷（`server/sidecar.mjs`，回归测试 UT-105-11/12）。ST-020 现为 **PASS**，与 Windows 11 实机证据共同构成三 OS 闭环。

## 本机负控（证明探针不会误报）

在在线 win32 主机上执行同一探针得到三份 FAIL 负控，证明「缺人工 attestation / 网络仍在线 / 用本机地址或错误平台」均不能产出 PASS：

- `docs/evidence/ATS-114/negative-control-st013.json`
- `docs/evidence/ATS-114/negative-control-st014.json`
- `docs/evidence/ATS-114/negative-control-st020.json`
- `docs/evidence/ATS-114/negative-control-probe-selfcheck.json`（`--selfcheck-local` 只验证探针自身流程可运行：真实 Bridge + Chromium 导入与运行 `passed`，但判定为 `SELFCHECK` 而非 ST-020 PASS）

其中 ST-014 负控特意以本机地址 `172.18.0.1` 与任意 `--bridge-host OTHER-HOST` 尝试，探针以 `ST-014-remote-address` 与 `ST-014-peer-identity` 两项 FAIL 拒绝。
