# ATS-110 证据 · 本地 Token/Origin/随机端口/启动握手收敛

- 泳道 H（`agent/w3/session-trust`），设计：`docs/53-ATS110-SESSION-HARDENING.md`。
- 环境：node v22.23.4 / win32 x64。端口纪律：源码/测试/探针/文档无端口字面量（默认端口写作「默认端口（ATS_PORT）」）；证据 `.log` 中的端口是实测动态值，不在 ATS-301 审计扩展名范围。

## 证据与 commit 锚点

| 文件 | 内容 | 产生它的 commit |
|---|---|---|
| `01-baseline.log` | 设计前基线探针（B1–B7）：token 48hex/重启失效、Host/Origin 闸、CSP 硬编码默认端口、非默认端口 CSP 失配、占用端口 exit 1（ATS-105）。**含测量陷阱如实记录**：fetch/undici 丢弃 Host 覆盖头，Host 断言必须走原始 http.request | `22d0e80`（基线树，探针随设计 commit `8e32b17` 入库） |
| `02-node-test-ats110-ut.log` | UT：策略真值表 + 握手往返/损坏容忍/原子写/形状校验，9/9 pass | `e508753` |
| `03-node-test-ats110-it.log` | 真实 Bridge IT（freePort + ATS_DATA_DIR 隔离 + ATS_PORT，20s 启动窗口）：IT-110-01..10，10/10 pass。含端口冲突安全回退、默认端口策略、ATS-105 显式端口严格契约保留 | `e508753` |
| `04-mutants-red.log` | 变异负控（**副本**注入，真实树不动）：M1 Host 闸删除 / M2 token 固定 / M3 回退删除 / M4 CSP 错端口 / M5 握手不写 —— **mutants red: 5 / 5**，同轮未变异对照 **controls green: 5 / 5** | `e508753` |
| `05-restore-green.log` | 变异轮后真实树复跑 UT+IT：19/19 pass（变异在副本上，真实树无需恢复，复跑证绿） | `e508753` |
| `06-regression.log` | 冻结接线回归：w3-integration-routes 12 项 + ats105 bridge-it/sidecar + security-api + page.tsx 锚点套件（ats211-ui/st/draft、ats310、ats312-ui）：105 pass / 0 fail / 4 skip（skip 为 security-api 既有的 ATS402_REAL_CREDENTIAL_STORE 门控，与本任务无关） | `e508753` |

## 验收对照（WBS：跨域与非法 Host 拒绝；重启 token 失效；端口冲突安全回退；UT,IT）

| 验收项 | 证据 | 结论 |
|---|---|---|
| 跨域与非法 Host 拒绝 | IT-110-02/03（原始客户端 Host  spoof → 403 INVALID_HOST；外来 Origin → 403 ORIGIN_NOT_ALLOWED；白名单 Origin ACAO 回显）；回退端口上同样拒绝（IT-110-08） | 实测通过 |
| 重启 token 失效 | IT-110-05（重启 token 变化、旧 token 401）；基线 B1 | 实测通过 |
| 端口冲突安全回退 | IT-110-08（占用 → OS 随机端口 + 握手 fallback 记录 + 闸/CSP 跟随）、IT-110-09（默认端口策略）、IT-110-10（显式端口严格契约保留，ATS-105 IT-105-01 同轮绿） | 实测通过 |
| 启动握手 | IT-110-07（文件/stdout/HTTP 三通道，不含 token） | 实测通过 |

## 诚实边界

1. **跨源上下文（Next dev / Tauri 壳）在回退端口下的端到端可用性未实测**：需 `api.ts` 注入分支（docs/53 §8.1 接线说明）与壳侧读握手注入配合，两者均不在本泳道独占面。Bridge 自 serve 的同源 UI 在任意端口可用（同源 + 动态 CSP，IT-110-06/08 实测）。
2. 强杀（taskkill /F）不触发退出钩子：握手文件可能残留，读者须按 pid 判陈旧（docs/53 §7）；未做跨机器 pid 复用防伪。
3. IT-110-09 的默认端口策略断言兼容「默认端口空闲/被占」两种机器状态，不假设空闲。
4. 浏览器 ST 不在本任务验收方式（UT,IT）内，未执行。
5. 变异负控在 `.ats110-scratch/` 副本上进行，真实源码树从未被注入；scratch 收工前清理。

## 集成者待办（本泳道不碰共享文件）

- ADR §3.1 端口清单：运行时硬编码 8 → 6（移除 CSP 与页脚两处字面量）；Host 正则移位 1560 → 1572 且语义改为实际端口。精确清单见 docs/53 §8.2。
- `apps/studio/lib/api.ts` 注入分支：docs/53 §8.1（精确插入位置 `apps/studio/lib/api.ts:107` 之前）。
- `wbs_common.py` MARKERS 追加 `【ATS-110】`（与更新器同 commit）；rebase 冲突保留双方。