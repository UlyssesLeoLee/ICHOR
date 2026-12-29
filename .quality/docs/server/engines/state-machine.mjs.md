# Technical Design: `server/engines/state-machine.mjs`

Source: `server/engines/state-machine.mjs`
Source-SHA256: `d3443a57a5bc0281fd79343dfaf4d38adf22a6da913618d1e43d9b721400ba6d`
Design authority: docs/00-INDEX.md; docs/77-DEV-WBS-2026-12-W12B.md

## Responsibility

ATS-305 纯核心重试触发归属、失败分类、取消/中断状态机与可复算摘要。

## Verification

tests/ats305-state-machine.test.mjs
