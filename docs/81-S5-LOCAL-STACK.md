# 81 · S5 本地可交付栈设计与验收边界（ATS-503 ~ ATS-518）

- 基线：`c74c9b69`（W12c 全量自测零失败 + v0.3.0 基线 + 真 MSVC Tauri EXE）
- 目的：把 WBS 中仍为「未开始」的 15 项全部推进为**有真实实现与实测证据、待人工/外部验收**的状态，不伪造外部授权环境下的 PASS，不擅自把需要真实外部验收的项写成「已完成」。
- 架构纪律：沿用 `server/control-plane/*`（独立部署面，不 import 本地 Bridge、不接受本地 token、不出现本地绝对路径）与既有纯核心（仅 `node:crypto`）+ 注入持久化/HTTP 的模式；所有写操作保留人工署名（`actor`）与显式确认（`confirmToken`），`autoCommit`/`autoMerge`/`release`/`bypass` 恒拒；服务端口一律来自 `freePort()` 或环境注入，不在源码中硬编码默认端口。

## 1 · 本波次契约与工件

| WBS | 契约 / 模块 | 本地可实测范围 | 明确未验证边界（不宣称 PASS） |
| --- | --- | --- | --- |
| ATS-503 | `ai-remote-node/v1` · `server/remote-runner/enrollment.mjs`, `agent.mjs` | Ed25519 节点密钥、挑战-响应签名注册、请求签名、心跳/断线检测、重连后租约与队列状态一致、仅接收授权作业 | 跨主机 LAN/云端节点、真实 TLS 与硬件 TPM 证明 |
| ATS-504 | `ai-remote-workspace/v1` · `server/remote-runner/isolation.mjs` | 精确 40-hex Git SHA 的 `worktree add --detach`、路径包含校验、符号链接逃逸拒绝、CPU/时长/输出配额、任务结束与异常回收 | 容器级 cgroup 强隔离、真实远程节点文件系统 |
| ATS-505 | `ai-ci-adapter/v1` · `server/remote-runner/ci-adapter.mjs` | 工作流派发、commit/status/runId 双向映射、重复 webhook HMAC 验签与幂等回填、外来 URL 默认拒绝 | 真实 GitHub Actions 与真实仓库 token |
| ATS-507 | `ai-oidc-session/v1` · `server/control-plane/oidc.mjs` | JWS(JWKS kid) 验签、issuer/audience/exp/nbf/azp/nonce 校验、会话创建/查询/过期/撤销、租户由服务端推导 | 真实外部 IdP（OIDC Discovery 真端点）与真实企业目录 |
| ATS-508 | `ai-rbac-audit/v1` · `server/control-plane/rbac.mjs` | Viewer/Editor/Executor/Admin 四级权限矩阵默认拒绝、跨租户不可见、所有修改/运行/导出/秘密访问写进 SHA-256 哈希链审计 | 外部防篡改审计存储与第三方合规审批 |
| ATS-509 | `ai-evidence-s3/v1` · `server/remote-runner/evidence-store.mjs` | S3 兼容分段上传与断点续传、SHA-256 复算、租户前缀隔离与签名 URL、生命周期到期只删证据不删 Run 元数据 | 真实 AWS S3/MinIO、真实跨区域复制与真实对象锁 |
| ATS-510 | `ai-local-first-sync/v1` · `server/remote-runner/sync.mjs` | 修订号/向量时钟三方合并、Git 脚本正文不双写、断网编辑重放、冲突显式报 `SYNC_CONFLICT` 且需人工署名解决 | 多端真实离线并发与生产数据库冲突压测 |
| ATS-513 | `ai-team-console/v1` · `apps/studio/desktop/team.html` + `apps/studio/public/team.js` | 团队工作区、Runner 在线状态、审计历史、队列定位；按角色隐藏/禁用操作；真实 Chromium 渲染与零 console 错误 | 真实多租户生产数据与真实 OIDC 登录态 |
| ATS-514 | `ai-exploration-poc/v1` · `server/ai/exploration/*` | 范围与时间双预算下的候选脚本探索，输出 proposal；候选不自动进入基线，需人工确认令牌与署名 | 真实模型提供商与真实被测仓库试点 |
| ATS-515 | `ai-load-soak/v1` · `tools/ats515-probes/soak.mjs` | 本机并行作业、socket 级断连与恢复、证据 SHA-256 完整性、零串租户、实测吞吐基线 | 物理断网（ST-013）、同 LAN 他机（ST-014）、多 OS（ST-020） |
| ATS-516 | `ai-security-probe/v1` · `tools/ats516-probes/security.mjs` | 越权、租户混淆、路径穿越、符号链接逃逸、未签名作业、webhook 伪造/重放、出口策略、SPDX 依赖许可检查 | 第三方授权渗透测试与真实外部攻击者 |
| ATS-517 | `ai-release-runbook/v1` · `docs/82-ATS517-RELEASE-RUNBOOK.md`, `tools/ats517-probes/upgrade-rollback.mjs` | Windows 已构建 MSVC EXE 的升级/回滚实测、发行 ZIP 确定性校验、签名验证核心负控与运行手册 | 真实代码签名证书、macOS/Linux 安装包与真机升级 |
| ATS-518 | `ai-uat-readiness/v1` · `tools/ats518-probes/uat-readiness.mjs`, `tools/ats518-probes/pilot-uat-probe.mjs` | 汇总 UT/IT/ST/门禁/SPDX/SBOM 与真实证据计数；项目所有者授权三 OS 外部 Runner 执行试点 UAT 场景闭环（导入→受控编辑→运行→证据、Chromium UI、RBAC/审计、升级回滚） | 真实试点用户/缺陷单、生产外部 IdP/S3/多租户、原生签名安装包与实名人工出厂签字（明确 PENDING） |
| ATS-114 / ATS-116 | `docs/09-ST-TEST-DESIGN.md`, `docs/80-ATS319-V030-BASELINE.md` | 24/24 ST PASS 证据保留；ST-013/014/020 授权环境复验并如实记录；v0.1.1 封板风险判定「按外部授权 Runner 实测证据封板」 | ST-014 第二台物理机箱形态未实测、不写「阻断项为零」 |

## 2 · 安全与结构边界

1. 控制面只接受不透明 UID，任何请求/响应中出现本地绝对路径、目录穿越、`path`/`repository_url` 字段或本地 Bridge token 形态一律拒绝（沿用 `server/control-plane/boundary.mjs`）。
2. 节点认证与控制面用户认证凭据不共享：节点用 Ed25519 请求签名 +  nonce/timestamp 重放窗口；用户用 OIDC JWS；两者均不得使用本地 Bridge 的 `X-ATS-Token`。
3. 作业派发、证据访问与审计读取均先做租户推导再做角色授权；他租户资源与不存在资源返回同一错误码，避免资源枚举。
4. 所有变更写审计事件：`canonicalJson` + SHA-256 `prev`/`digest` 链；任何篡改/断链在校验中报错，不静默修复。
5. 探索 Agent、CI 回填、同步冲突解决均不绕过人工确认闸门；禁用动作白名单为空。
6. 新 Markdown 文档不写任何硬编码默认端口字面量，端口均由 `freePort()`/环境注入，避免破坏 ATS-301 端口审计；新增 `docs/16-BASELINE-ADR.md` 中不存在的文件行号引用。

## 3 · 证据与验收口径

- 每个模块：`tests/ats5xx-*.test.mjs` 纯核心 UT + `tools/ats5xx-probes/` 或 `docs/evidence/ATS-5xx/` 下的真实本地 HTTP/Git/Chromium 探针日志。
- WBS：15 项逐一使用独占 `【ATS-xxx】` 标记与 surgical updater 写 `待审核 / 1 / 0`，在 `总览 D7` 中声明已实测范围与未验证边界；不将任何外部阻断项伪写为「已完成」。
- 最终全量自测：重新生成 `docs/evidence/SELF-TEST/manifest.json` 与 `cases.csv`，刷新 `CHECKSUMS.sha256` 与 `.quality` 双登记，提交后分片执行完整自测，要求 `fail=0`；ATS-301 综合门禁与 checksum 校验同时为 `OK`。
