# Technical Design: `tools/self-test/run.mjs`

Source: `tools/self-test/run.mjs`
Source-SHA256: `aa2e24afc3431d8192beb500ce2e903c4b38f99b4a6eb52812cac15931c32bf8`
Design authority: docs/73-SELF-TEST-SUITE.md §1–§2

## Responsibility

独立端口全量自测执行器：freePort 启动隔离 Bridge、单文件进程池、失败文件单独分诊、JUnit/TRIAGE/日志落盘与 TMS 回流；不硬编码默认端口。

## Verification

tests/project-self-test-suite.test.mjs; docs/evidence/SELF-TEST/README.md
