# Technical Design: `tools/self-test/run.mjs`

Source: `tools/self-test/run.mjs`
Source-SHA256: `7a414167de08eb7810ca6c5c15c23f01748f5d1a7a8f3a0e712ce1b2eeadf05b`
Design authority: docs/73-SELF-TEST-SUITE.md §1–§2

## Responsibility

独立端口全量自测执行器：freePort 启动隔离 Bridge、单文件进程池、失败文件单独分诊、JUnit/TRIAGE/日志落盘与 TMS 回流；不硬编码默认端口。

## Verification

tests/project-self-test-suite.test.mjs; docs/evidence/SELF-TEST/README.md
