# Technical Design: `tools/self-test/generate.mjs`

Source: `tools/self-test/generate.mjs`
Source-SHA256: `5b6a237e16afb0d6df0a3e39d648a6dbb85b08cd3da54d1075791497d064a38f`
Design authority: docs/73-SELF-TEST-SUITE.md §1

## Responsibility

确定性生成项目自身全量自动测试清单（manifest.json、cases.csv）与聚合自检脚本 tests/project-self-test-suite.test.mjs。

## Verification

tests/project-self-test-suite.test.mjs
