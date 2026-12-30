# Test Design: `tools/self-test/run.mjs`

Source: `tools/self-test/run.mjs`
Source-SHA256: `7a414167de08eb7810ca6c5c15c23f01748f5d1a7a8f3a0e712ce1b2eeadf05b`
Design authority: docs/73-SELF-TEST-SUITE.md §1–§2

## Test Strategy

通过 --shard=K/N 分片执行 3235 项断言级用例并合流摄入两端口 TMS；SELF-02/03 验证独立端口契约面与门禁。

## Verification

tests/project-self-test-suite.test.mjs; docs/evidence/SELF-TEST/README.md
