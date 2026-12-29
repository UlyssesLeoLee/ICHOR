# Test Design: `tools/self-test/run.mjs`

Source: `tools/self-test/run.mjs`
Source-SHA256: `c3ecb6d7d01f07e02b816af7241c5f3b955f10374c6be49e30c12d5d46d379b0`
Design authority: docs/73-SELF-TEST-SUITE.md §1–§2

## Test Strategy

真实执行 3212 项断言级用例并摄入两端口 TMS；SELF-02/03 验证独立端口契约面与门禁。

## Verification

tests/project-self-test-suite.test.mjs; docs/evidence/SELF-TEST/README.md
