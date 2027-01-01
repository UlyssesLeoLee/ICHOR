# Technical Design: `tools/self-test/generate.mjs`

Source: `tools/self-test/generate.mjs`
Source-SHA256: `138265c841e808bbd04ebb6eaf4f7f1b18608d17f67699b212068ee49bdb23b6`
Design authority: docs/73-SELF-TEST-SUITE.md §1

## Responsibility

确定性生成项目自身全量自动测试清单（manifest.json、cases.csv）与聚合自检脚本 tests/project-self-test-suite.test.mjs。

## Verification

tests/project-self-test-suite.test.mjs
