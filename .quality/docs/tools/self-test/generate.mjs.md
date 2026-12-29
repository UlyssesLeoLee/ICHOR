# Technical Design: `tools/self-test/generate.mjs`

Source: `tools/self-test/generate.mjs`
Source-SHA256: `043128724cfa7fd91f40040b3ec93e27508349c95352d0ae66f362d7c9d82b9e`
Design authority: docs/73-SELF-TEST-SUITE.md §1

## Responsibility

确定性生成项目自身全量自动测试清单（manifest.json、cases.csv）与聚合自检脚本 tests/project-self-test-suite.test.mjs。

## Verification

tests/project-self-test-suite.test.mjs
