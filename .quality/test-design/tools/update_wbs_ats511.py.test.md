# Test Design: `tools/update_wbs_ats511.py`

Source: `tools/update_wbs_ats511.py`
Source-SHA256: `f190be86a3140e4c964b0e89a4a75b235a110cf7fabfc485cdacd2781fcdaa68`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

docs/WBS.xlsx
