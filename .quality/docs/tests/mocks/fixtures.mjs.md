# Technical Design: `tests/mocks/fixtures.mjs`

Source: `tests/mocks/fixtures.mjs`
Source-SHA256: `696a26b8dd42ec01f51099a0b1860a9ad80081d2465e900bcec769f32c73c149`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
隔离合成夹具（项目、证据清单）与自动清理，明确非 ST 真实浏览器证据边界。

## Verification
tests/mock-framework.test.mjs; tests/mock-boundary-integration.test.mjs
