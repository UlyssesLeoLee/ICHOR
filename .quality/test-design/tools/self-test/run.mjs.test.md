# Test Design: `tools/self-test/run.mjs`

Source: `tools/self-test/run.mjs`
Source-SHA256: `e430f34e1eb6cf694654fd86308bfd623bf3273f664a5499cbf8c93698c38e8a`
Design authority: docs/73-SELF-TEST-SUITE.md §1–§2

## Test Strategy

真实执行 3212 项断言级用例并摄入两端口 TMS；SELF-02/03 验证独立端口契约面与门禁。

## Verification

tests/project-self-test-suite.test.mjs; docs/evidence/SELF-TEST/README.md
