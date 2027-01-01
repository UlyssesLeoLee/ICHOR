# Technical Design: `tools/self-test/run.mjs`

Source: `tools/self-test/run.mjs`
Source-SHA256: `5bb2f106e4e73d4cc2632632169b5ddf882d2dd324c8a78c48d1af75dd8ff561`
Design authority: docs/73-SELF-TEST-SUITE.md §1–§2

## Responsibility

独立端口全量自测执行器：freePort 启动隔离 Bridge、单文件进程池、失败文件单独分诊、JUnit/TRIAGE/日志落盘与 TMS 回流；不硬编码默认端口。

## Verification

tests/project-self-test-suite.test.mjs; docs/evidence/SELF-TEST/README.md
