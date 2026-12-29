# Test Design: `tools/self-test/run.mjs`

Source: `tools/self-test/run.mjs`
Source-SHA256: `aa2e24afc3431d8192beb500ce2e903c4b38f99b4a6eb52812cac15931c32bf8`
Design authority: docs/73-SELF-TEST-SUITE.md §1–§2

## Test Strategy

通过 --shard=K/N 分片执行 3235 项断言级用例并合流摄入两端口 TMS；SELF-02/03 验证独立端口契约面与门禁。

## Verification

tests/project-self-test-suite.test.mjs; docs/evidence/SELF-TEST/README.md
