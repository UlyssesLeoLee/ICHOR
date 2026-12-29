# Test Design: `tools/update_wbs_ats304.py`

Source: `tools/update_wbs_ats304.py`
Source-SHA256: `445af506660ade65bf80d8eeeb02bdfe88ed7c7bd9f5115ace9ed22e6074c384`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

docs/WBS.xlsx
