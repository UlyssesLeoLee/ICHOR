# Test Design: `tools/update_wbs_ats316.py`

Source: `tools/update_wbs_ats316.py`
Source-SHA256: `79ab1623de048207aec11ca5c68d24b46a54470ee49aa9787d1422a96c6a2072`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

docs/WBS.xlsx
