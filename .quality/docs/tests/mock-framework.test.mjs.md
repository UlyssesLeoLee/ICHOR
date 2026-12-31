# Technical Design: `tests/mock-framework.test.mjs`

Source: `tests/mock-framework.test.mjs`
Source-SHA256: `b46c95e79416378686aaeb0613219c50a5d7a3413427cb46f0ff065f1abd6400`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
统一 Mock 框架自身 15 组 UT 与负控。

## Verification
node --test tests/mock-framework.test.mjs
