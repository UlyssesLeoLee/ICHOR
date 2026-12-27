# Technical Design: `docs/68-ATS408-APPROVAL-LOOP.md`

Source: `docs/68-ATS408-APPROVAL-LOOP.md`
Source-SHA256: `0c19740e10b491e9af98c923d49f47dd604ab98a44aecb92ed11e88792ab4d27`
Design authority: `docs/68-DEV-WBS-2026-12-W6.md §2` / `docs/68-ATS408-APPROVAL-LOOP.md`

## Responsibility

ATS-408 泳道 A 设计契约（`ai-approval-loop/v1`）：人工审批状态机、防篡改事件链、
注入式步骤执行与真实 HTTP handler；主工作区零写入、无自动合入路径。

## Verification

tests/ats408-approval.test.mjs; tests/ats408-approval-it.test.mjs; tests/ats408-mutation.test.mjs; docs/evidence/ATS-408/
