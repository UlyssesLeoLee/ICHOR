# Technical Design: `tools/self-test/run.mjs`

Source: `tools/self-test/run.mjs`
Source-SHA256: `c3ecb6d7d01f07e02b816af7241c5f3b955f10374c6be49e30c12d5d46d379b0`
Design authority: docs/73-SELF-TEST-SUITE.md §1–§2

## Responsibility

独立端口全量自测执行器：freePort 启动隔离 Bridge、单文件进程池、失败文件单独分诊、JUnit/TRIAGE/日志落盘与 TMS 回流；不硬编码默认端口。

## Verification

tests/project-self-test-suite.test.mjs; docs/evidence/SELF-TEST/README.md
