# ATS-304 证据索引（复核入口）

> 本 README 仅基于本目录既有日志编制，作为复核索引；**未新增任何测试，未宣称新的 PASS**。

## 实测日志

| 日志 | 实测输出 |
|---|---|
| `ut.log` | `# tests 4` / `# pass 4` / `# fail 0` / `# skipped 0` |
| `it.log` | `# tests 6` / `# pass 6` / `# fail 0` / `# skipped 0` |

覆盖：双引擎契约词表、人工身份守卫、双引擎 run/attempt 规范化与可重放摘要、会话令牌门控、
Playwright + WDIO 运行/尝试/原生证据经 HTTP 统一等本地回环实测。

## 未验证边界（逐字摘自 WBS）

> （如实记录）：未运行 WDIO Tauri Service、未执行真机窗口 IPC/ST。

该外部/真机范围未实测，不作 PASS 外推；复核时须按 `docs/evidence/REVIEW-BACKLOG.md` §0 逐项签字，
或由具名责任人给出显式风险豁免。
