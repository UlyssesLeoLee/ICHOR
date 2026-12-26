# Technical Design: `server/ai/diff-review/index.mjs`

Source: `server/ai/diff-review/index.mjs`
Source-SHA256: `fb37a6e05ba7cc9c39e79afc90a5a77ab9bf925aa6aa289a15e788b33382dfa1`
Design authority: `docs/67-ATS407-DIFF-REVIEW.md §2`

## Responsibility

ATS-407 統一導出入口（model + handler），供集成者掛到 Bridge。

## Verification

tests/w5-integration-routes.test.mjs
