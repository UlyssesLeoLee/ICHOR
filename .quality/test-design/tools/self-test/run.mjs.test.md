# Test Design: `tools/self-test/run.mjs`

Source: `tools/self-test/run.mjs`
Source-SHA256: `5bb2f106e4e73d4cc2632632169b5ddf882d2dd324c8a78c48d1af75dd8ff561`
Design authority: docs/73-SELF-TEST-SUITE.md §1–§2

## Test Strategy

通过 --shard=K/N 分片执行 3235 项断言级用例并合流摄入两端口 TMS；SELF-02/03 验证独立端口契约面与门禁。

## Verification

tests/project-self-test-suite.test.mjs; docs/evidence/SELF-TEST/README.md
