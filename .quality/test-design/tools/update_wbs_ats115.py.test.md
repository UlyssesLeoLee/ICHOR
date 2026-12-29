# Test Design: `tools/update_wbs_ats115.py`

Source: `tools/update_wbs_ats115.py`
Source-SHA256: `1a38a53ec597a123858ac66351aac33e0640f5bb68eada9b776d57fe368bdeb4`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

docs/WBS.xlsx
