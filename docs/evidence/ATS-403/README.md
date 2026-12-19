# ATS-403 证据索引（README，W3 治理补写）

> W3 波次1 泳道G 治理补写（2026-12-19，分支 `agent/w3/governance`，基于 dev `e92e024`）。
> **全部数字摘自本目录既有日志实测输出，未新增任何测试**。
> 子目录 `reviewer-probes/` 另有原负责人的 README 与 4 份探针原始输出。

## 交付物概述

可替换模型 API 适配器与错误回退：两种兼容协议、可配置提供商列表、错误回退链（fallback deadline/abort）、
密钥只在发请求时从凭据库取；外传载荷与授权绑定。

## commit 锚点（日志头实测，格式规范）

- 全部日志：commit `f1bed1d126d3916969828f3fa411a0f5955d2858`，node v24.19.0，win32 x64，
  timestamp 2026-11-17，repo root `D:/ICHOR`。

## 日志索引（13 份日志 + reviewer-probes 子目录）

| 日志 | 内容 | 实测结果 |
|---|---|---|
| `01-ai-adapter-ut.log` | tests/ai-adapter.test.mjs | tests 82 / pass 82 / fail 0 |
| `02-ai-api-it.log` | AI API IT | tests 22 / pass 22 / fail 0 |
| `03-ai-boundary-probe.log` / `03b-ai-round2-probe.log` | 边界/第二轮探针 | 各 RESULT: OK |
| `04-full-test-suite.log` | npm test | tests 1899 / pass 1880 / fail 0 / skipped 19 |
| `05-deps-manifest.log` | 依赖清单比对 | RESULT: OK |
| `06-syntax-check.log` | 语法检查 | 输出记录 |
| `07-wbs-row.log` / `07b-wbs-row-check.log` | WBS 行 / 一致性 | 输出记录 / OK: row 与 narrative 一致 |
| `08-agent-boundary-probe.log` / `09-security-boundary-probe.log` | Agent/安全边界 | 输出记录 |
| `10-ats101-port-audit.log` | 端口审计 | **RESULT: MISMATCH，exit 1**：16 §3.1 声称 9 处、实测 11 处（缺 server/index.mjs:86、:1393、tools/ats307-probes/probe-api.mjs:29、:69），见下 |
| `11-reviewer-probes.log` | 评审探针汇总 | RESULT: OK -- every gating probe exited 0（r1-api exit 1 标注 KNOWN probe artifact, informational only） |
| `reviewer-probes/`（README+4 日志） | r1/r2 探针原始输出 | 见其 README |

## 缺什么证据 / 未验证项（如实，复核必读）

- **10 号端口审计 MISMATCH（exit 1）在本目录无后续整改日志**：复核须核实该发现的处置结论
  （16 §3.1 是否已在后续 commit 补齐；当前 dev 树其他目录的端口审计 OK 属别的树，不能直接替它作证）。
- **R2-P6 偶发并发超时**：见 `docs/evidence/BASELINE-FAILURES.md` #8——本目录 01 号 82/82 为单文件跑；
  全量并发下偶发超时的定性仍待核实，复核结论必须显式处置该分诊。
- 采集环境 node v24.19.0 与当前基线 v22.23.4 不同；未在当前 dev 树复跑。